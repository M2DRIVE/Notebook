type TopicContentMode = "both" | "cards" | "stickies";
type TopicCardView = "deck" | "grid";
type FolderGroup = { id: number; name: string; sortOrder: number };
type Topic = { id: number; name: string; color: string; contentMode: TopicContentMode; cardView: TopicCardView; folderId: number | null; sortOrder: number };
type Sticky = { id: number; topicId: number; content: string; sortOrder: number };
type NoteCard = { id: number; topicId: number; title: string; content: string; sortOrder: number };
type NotebookBackup = { folderModelVersion: 2; folders: FolderGroup[]; topics: Topic[]; stickies: Sticky[]; cards: NoteCard[] };

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname !== "/api/notebook") return json({ error: "Not found" }, 404);

    const ownerId = authenticatedEmail(request, env);
    if (!ownerId) return json({ error: "Cloudflare Access sign-in required" }, 401);
    if (env.ALLOWED_EMAIL && ownerId !== env.ALLOWED_EMAIL.trim().toLowerCase()) {
      return json({ error: "This account is not allowed to open this notebook" }, 403);
    }

    try {
      if (request.method === "GET") {
        await initializeFolders(env.DB, ownerId);
        return json(await readNotebook(env.DB, ownerId));
      }
      if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);

      const body = await request.json() as Record<string, unknown>;
      const action = String(body.action ?? "");

      if (action === "createFolder") {
        await initializeFolders(env.DB, ownerId);
        const [created] = await env.DB.batch([
          env.DB.prepare(`INSERT INTO folders (user_id, name, sort_order)
            SELECT ?, ?, COALESCE(MAX(sort_order), -1) + 1 FROM folders WHERE user_id = ?
            RETURNING id, name, sort_order AS sortOrder`)
            .bind(ownerId, clean(body.name, 60) || "New folder", ownerId),
          env.DB.prepare(`UPDATE topics SET folder_id = (SELECT MAX(id) FROM folders WHERE user_id = ?)
            WHERE user_id = ? AND folder_id IS NULL`).bind(ownerId, ownerId),
        ]);
        return json({ folder: created.results[0] });
      }

      if (action === "reorderFolders") {
        if (!Array.isArray(body.folderIds) || !body.folderIds.length ||
            !body.folderIds.every((id) => typeof id === "number" && Number.isSafeInteger(id) && id > 0)) {
          return json({ error: "Invalid folder order" }, 400);
        }
        const folderIds = body.folderIds as number[];
        const requested = new Set(folderIds);
        const { results } = await env.DB.prepare("SELECT id FROM folders WHERE user_id = ?")
          .bind(ownerId).all<{ id: number }>();
        if (requested.size !== folderIds.length || results.length !== requested.size ||
            results.some(({ id }) => !requested.has(id))) {
          return json({ error: "Invalid folder order" }, 400);
        }
        await env.DB.batch(folderIds.map((id, index) => env.DB.prepare(
          "UPDATE folders SET sort_order = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?",
        ).bind(index, id, ownerId)));
        return json({ ok: true });
      }

      if (action === "updateFolder") {
        const result = await env.DB.prepare(
          "UPDATE folders SET name = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?",
        ).bind(clean(body.name, 60) || "Untitled folder", numberId(body.id), ownerId).run();
        if (!result.meta.changes) return json({ error: "Folder not found" }, 404);
        return json({ ok: true });
      }

      if (action === "deleteFolder") {
        const id = numberId(body.id);
        const [, result, remaining] = await env.DB.batch<{ id: number }>([
          env.DB.prepare(`UPDATE topics SET folder_id = (
              SELECT id FROM folders WHERE user_id = ? AND id <> ? ORDER BY sort_order, id LIMIT 1
            ) WHERE user_id = ? AND folder_id = ?`).bind(ownerId, id, ownerId, id),
          env.DB.prepare("DELETE FROM folders WHERE id = ? AND user_id = ?").bind(id, ownerId),
          env.DB.prepare("SELECT id FROM folders WHERE user_id = ? ORDER BY sort_order, id LIMIT 1").bind(ownerId),
        ]);
        if (!result.meta.changes) return json({ error: "Folder not found" }, 404);
        return json({ movedTo: remaining.results[0]?.id ?? null });
      }

      if (action === "createTopic") {
        const folderId = numberId(body.folderId);
        await assertFolderOwner(env.DB, ownerId, folderId);
        const countRow = await env.DB.prepare("SELECT COUNT(*) AS count FROM topics WHERE user_id = ? AND folder_id = ?").bind(ownerId, folderId).first<{ count: number }>();
        const count = Number(countRow?.count ?? 0);
        const topic = await env.DB.prepare(
          `INSERT INTO topics (user_id, name, color, folder_id, sort_order)
           VALUES (?, ?, ?, ?, ?)
           RETURNING id, name, color, content_mode AS contentMode, card_view AS cardView, folder_id AS folderId, sort_order AS sortOrder`,
        ).bind(ownerId, clean(body.name, 60) || "New topic", clean(body.color, 16) || "#5b9cf2", folderId, count).first<Topic>();
        return json({ topic });
      }

      if (action === "updateTopic") {
        const id = numberId(body.id);
        const folderId = optionalFolderId(body.folderId);
        await assertFolderOwner(env.DB, ownerId, folderId);
        const current = await env.DB.prepare("SELECT folder_id AS folderId, sort_order AS sortOrder FROM topics WHERE id = ? AND user_id = ?").bind(id, ownerId).first<{ folderId: number | null; sortOrder: number }>();
        if (!current) return json({ error: "Topic not found" }, 404);
        let sortOrder = current.sortOrder;
        if (current.folderId !== folderId) {
          const count = folderId === null
            ? await env.DB.prepare("SELECT COUNT(*) AS count FROM topics WHERE user_id = ? AND folder_id IS NULL").bind(ownerId).first<{ count: number }>()
            : await env.DB.prepare("SELECT COUNT(*) AS count FROM topics WHERE user_id = ? AND folder_id = ?").bind(ownerId, folderId).first<{ count: number }>();
          sortOrder = Number(count?.count ?? 0);
        }
        await env.DB.prepare(
          `UPDATE topics SET name = ?, color = ?, folder_id = ?, sort_order = ?, updated_at = CURRENT_TIMESTAMP
           WHERE id = ? AND user_id = ?`,
        ).bind(clean(body.name, 60) || "Untitled topic", clean(body.color, 16) || "#5b9cf2", folderId, sortOrder, id, ownerId).run();
        return json({ ok: true });
      }

      if (action === "updateTopicContentMode") {
        const id = numberId(body.id);
        const contentMode = topicContentMode(body.contentMode);
        if (contentMode === "cards") {
          const stickies = await env.DB.prepare(
            "SELECT COUNT(*) AS count FROM stickies WHERE topic_id = ? AND user_id = ? AND TRIM(content) <> ''",
          ).bind(id, ownerId).first<{ count: number }>();
          if (Number(stickies?.count ?? 0) > 0) {
            return json({ error: "Clear this topic's sticky-note text before switching to notecards only." }, 409);
          }
        }
        if (contentMode === "stickies") {
          const cards = await env.DB.prepare(
            "SELECT COUNT(*) AS count FROM note_cards WHERE topic_id = ? AND user_id = ? AND (TRIM(title) <> '' OR TRIM(content) <> '')",
          ).bind(id, ownerId).first<{ count: number }>();
          if (Number(cards?.count ?? 0) > 0) {
            return json({ error: "Clear this topic's notecard text before switching to sticky notes only." }, 409);
          }
        }
        const result = await env.DB.prepare(
          "UPDATE topics SET content_mode = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?",
        ).bind(contentMode, id, ownerId).run();
        if (!result.meta.changes) return json({ error: "Topic not found" }, 404);
        return json({ ok: true });
      }

      if (action === "updateTopicCardView") {
        const result = await env.DB.prepare(
          "UPDATE topics SET card_view = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?",
        ).bind(topicCardView(body.cardView), numberId(body.id), ownerId).run();
        if (!result.meta.changes) return json({ error: "Topic not found" }, 404);
        return json({ ok: true });
      }

      if (action === "reorderTopics") {
        const folderId = optionalFolderId(body.folderId);
        const topicIds = Array.isArray(body.topicIds) ? body.topicIds.map(numberId) : [];
        const owned = folderId === null
          ? await env.DB.prepare("SELECT id FROM topics WHERE user_id = ? AND folder_id IS NULL ORDER BY id").bind(ownerId).all<{ id: number }>()
          : await env.DB.prepare("SELECT id FROM topics WHERE user_id = ? AND folder_id = ? ORDER BY id").bind(ownerId, folderId).all<{ id: number }>();
        const ownedIds = owned.results.map((row) => row.id);
        const requested = [...topicIds].sort((a, b) => a - b);
        if (ownedIds.length !== requested.length || ownedIds.some((id, index) => id !== requested[index])) {
          return json({ error: "Invalid topic order" }, 400);
        }
        await env.DB.batch(topicIds.map((id, index) => env.DB.prepare(
          "UPDATE topics SET sort_order = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?",
        ).bind(index, id, ownerId)));
        return json({ ok: true });
      }

      if (action === "deleteTopic") {
        const id = numberId(body.id);
        await env.DB.batch([
          env.DB.prepare("DELETE FROM stickies WHERE topic_id = ? AND user_id = ?").bind(id, ownerId),
          env.DB.prepare("DELETE FROM note_cards WHERE topic_id = ? AND user_id = ?").bind(id, ownerId),
          env.DB.prepare("DELETE FROM topics WHERE id = ? AND user_id = ?").bind(id, ownerId),
        ]);
        return json({ ok: true });
      }

      if (action === "createSticky") {
        const topicId = numberId(body.topicId);
        const contentMode = await readTopicContentMode(env.DB, ownerId, topicId);
        if (!contentMode) return json({ error: "Topic not found" }, 404);
        if (contentMode === "cards") return json({ error: "Sticky notes are disabled for this topic" }, 409);
        const row = await env.DB.prepare(
          `INSERT INTO stickies (user_id, topic_id, sort_order)
           VALUES (?, ?, (SELECT COUNT(*) FROM stickies WHERE user_id = ? AND topic_id = ?))
           RETURNING id, topic_id AS topicId, content, sort_order AS sortOrder`,
        ).bind(ownerId, topicId, ownerId, topicId).first<Sticky>();
        return json({ sticky: row });
      }

      if (action === "updateSticky") {
        await env.DB.prepare(
          "UPDATE stickies SET content = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?",
        ).bind(clean(body.content, 10000), numberId(body.id), ownerId).run();
        return json({ ok: true });
      }

      if (action === "deleteSticky") {
        await env.DB.prepare("DELETE FROM stickies WHERE id = ? AND user_id = ?")
          .bind(numberId(body.id), ownerId).run();
        return json({ ok: true });
      }

      if (action === "reorderStickies") {
        const topicId = numberId(body.topicId);
        const stickyIds = Array.isArray(body.stickyIds) ? body.stickyIds.map(numberId) : [];
        const owned = await env.DB.prepare(
          "SELECT id FROM stickies WHERE topic_id = ? AND user_id = ? ORDER BY id",
        ).bind(topicId, ownerId).all<{ id: number }>();
        const ownedIds = owned.results.map((row) => row.id);
        const requested = [...stickyIds].sort((a, b) => a - b);
        if (ownedIds.length !== requested.length || ownedIds.some((id, index) => id !== requested[index])) {
          return json({ error: "Invalid sticky-note order" }, 400);
        }
        await env.DB.batch(stickyIds.map((id, index) => env.DB.prepare(
          "UPDATE stickies SET sort_order = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND topic_id = ? AND user_id = ?",
        ).bind(index, id, topicId, ownerId)));
        return json({ ok: true });
      }

      if (action === "createCard") {
        const topicId = numberId(body.topicId);
        const contentMode = await readTopicContentMode(env.DB, ownerId, topicId);
        if (!contentMode) return json({ error: "Topic not found" }, 404);
        if (contentMode === "stickies") return json({ error: "Notecards are disabled for this topic" }, 409);
        const row = await env.DB.prepare(
          `INSERT INTO note_cards (user_id, topic_id, sort_order)
           VALUES (?, ?, (SELECT COUNT(*) FROM note_cards WHERE user_id = ? AND topic_id = ?))
           RETURNING id, topic_id AS topicId, title, content, sort_order AS sortOrder`,
        ).bind(ownerId, topicId, ownerId, topicId).first<NoteCard>();
        return json({ card: row });
      }

      if (action === "updateCard") {
        const id = numberId(body.id);
        if ("title" in body && "content" in body) {
          await env.DB.prepare(
            "UPDATE note_cards SET title = ?, content = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?",
          ).bind(clean(body.title, 200), clean(body.content, 50000), id, ownerId).run();
        } else if ("title" in body) {
          await env.DB.prepare(
            "UPDATE note_cards SET title = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?",
          ).bind(clean(body.title, 200), id, ownerId).run();
        } else if ("content" in body) {
          await env.DB.prepare(
            "UPDATE note_cards SET content = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND user_id = ?",
          ).bind(clean(body.content, 50000), id, ownerId).run();
        }
        return json({ ok: true });
      }

      if (action === "deleteCard") {
        await env.DB.prepare("DELETE FROM note_cards WHERE id = ? AND user_id = ?")
          .bind(numberId(body.id), ownerId).run();
        return json({ ok: true });
      }

      if (action === "reorderCards") {
        const topicId = numberId(body.topicId);
        const cardIds = Array.isArray(body.cardIds) ? body.cardIds.map(numberId) : [];
        const owned = await env.DB.prepare(
          "SELECT id FROM note_cards WHERE topic_id = ? AND user_id = ? ORDER BY id",
        ).bind(topicId, ownerId).all<{ id: number }>();
        const ownedIds = owned.results.map((row) => row.id);
        const requested = [...cardIds].sort((a, b) => a - b);
        if (ownedIds.length !== requested.length || ownedIds.some((id, index) => id !== requested[index])) {
          return json({ error: "Invalid notecard order" }, 400);
        }
        await env.DB.batch(cardIds.map((id, index) => env.DB.prepare(
          "UPDATE note_cards SET sort_order = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND topic_id = ? AND user_id = ?",
        ).bind(index, id, topicId, ownerId)));
        return json({ ok: true });
      }

      if (action === "importBackup") {
        const backup = validateBackup(body.backup);
        await replaceNotebook(env.DB, ownerId, backup);
        return json({ ok: true });
      }

      return json({ error: "Unknown action" }, 400);
    } catch (error) {
      return json({ error: error instanceof Error ? error.message : "Notebook operation failed" }, 500);
    }
  },
} satisfies ExportedHandler<Env>;

function authenticatedEmail(request: Request, env: Env) {
  const url = new URL(request.url);
  if (url.hostname === "localhost" || url.hostname === "127.0.0.1") {
    return (env.DEV_USER_EMAIL || "local@example.com").trim().toLowerCase();
  }
  const assertion = request.headers.get("Cf-Access-Jwt-Assertion");
  const email = request.headers.get("Cf-Access-Authenticated-User-Email");
  return assertion && email ? email.trim().toLowerCase() : null;
}

// An empty legacy Home name records that the account already received its first real folder.
// Keep that marker after deleting the last folder so Home is never recreated on refresh.
async function initializeFolders(db: D1Database, ownerId: string) {
  const settings = await db.prepare("SELECT * FROM notebook_settings WHERE user_id = ?")
    .bind(ownerId).first<{ home_name: string; home_sort_order?: number }>();
  if (settings?.home_name === "") return;
  const homeOrder = settings?.home_sort_order ?? 0;
  const needsHome = "COALESCE((SELECT home_name FROM notebook_settings WHERE user_id = ?), 'Home') <> ''";
  await db.batch([
    db.prepare(`UPDATE folders SET sort_order = sort_order + 1
      WHERE user_id = ? AND sort_order >= ? AND ${needsHome}`).bind(ownerId, homeOrder, ownerId),
    db.prepare(`INSERT INTO folders (user_id, name, sort_order) SELECT ?, ?, ? WHERE ${needsHome}`)
      .bind(ownerId, settings?.home_name || "Home", homeOrder, ownerId),
    db.prepare(`UPDATE topics SET folder_id = (SELECT MAX(id) FROM folders WHERE user_id = ?)
      WHERE user_id = ? AND folder_id IS NULL AND ${needsHome}`).bind(ownerId, ownerId, ownerId),
    db.prepare(`INSERT INTO notebook_settings (user_id, home_name) VALUES (?, '')
      ON CONFLICT(user_id) DO UPDATE SET home_name = ''`).bind(ownerId),
  ]);
}

async function readNotebook(db: D1Database, ownerId: string): Promise<NotebookBackup> {
  const [folders, topics, stickies, cards] = await db.batch([
    db.prepare("SELECT id, name, sort_order AS sortOrder FROM folders WHERE user_id = ? ORDER BY sort_order, id").bind(ownerId),
    db.prepare("SELECT id, name, color, content_mode AS contentMode, card_view AS cardView, folder_id AS folderId, sort_order AS sortOrder FROM topics WHERE user_id = ? ORDER BY sort_order, id").bind(ownerId),
    db.prepare("SELECT id, topic_id AS topicId, content, sort_order AS sortOrder FROM stickies WHERE user_id = ? ORDER BY sort_order, id").bind(ownerId),
    db.prepare("SELECT id, topic_id AS topicId, title, content, sort_order AS sortOrder FROM note_cards WHERE user_id = ? ORDER BY sort_order, id").bind(ownerId),
  ]);
  return {
    folderModelVersion: 2,
    folders: folders.results as unknown as FolderGroup[],
    topics: topics.results as unknown as Topic[],
    stickies: stickies.results as unknown as Sticky[],
    cards: cards.results as unknown as NoteCard[],
  };
}

async function readTopicContentMode(db: D1Database, ownerId: string, topicId: number) {
  const topic = await db.prepare(
    "SELECT content_mode AS contentMode FROM topics WHERE id = ? AND user_id = ?",
  ).bind(topicId, ownerId).first<{ contentMode: TopicContentMode }>();
  return topic?.contentMode ?? null;
}

async function assertFolderOwner(db: D1Database, ownerId: string, folderId: number | null) {
  if (folderId === null) return;
  const folder = await db.prepare("SELECT id FROM folders WHERE id = ? AND user_id = ?").bind(folderId, ownerId).first<{ id: number }>();
  if (!folder) throw new Error("Folder not found");
}

async function replaceNotebook(db: D1Database, ownerId: string, backup: NotebookBackup) {
  await db.batch([
    db.prepare("DELETE FROM note_cards WHERE user_id = ?").bind(ownerId),
    db.prepare("DELETE FROM stickies WHERE user_id = ?").bind(ownerId),
    db.prepare("DELETE FROM topics WHERE user_id = ?").bind(ownerId),
    db.prepare("DELETE FROM folders WHERE user_id = ?").bind(ownerId),
    db.prepare(`INSERT INTO notebook_settings (user_id, home_name) VALUES (?, '')
      ON CONFLICT(user_id) DO UPDATE SET home_name = ''`).bind(ownerId),
  ]);

  const folderMap = new Map<number, number>();
  for (const [index, folder] of backup.folders.entries()) {
    const created = await db.prepare(
      "INSERT INTO folders (user_id, name, sort_order) VALUES (?, ?, ?) RETURNING id",
    ).bind(ownerId, clean(folder.name, 60) || "Untitled folder", safeOrder(folder.sortOrder, index)).first<{ id: number }>();
    if (created) folderMap.set(folder.id, created.id);
  }

  const topicMap = new Map<number, number>();
  const topicsWithStickyContent = new Set(backup.stickies.filter((sticky) => clean(sticky.content, 10000).trim()).map((sticky) => sticky.topicId));
  const topicsWithCardContent = new Set(backup.cards.filter((card) => clean(card.title, 200).trim() || clean(card.content, 50000).trim()).map((card) => card.topicId));
  for (const [index, topic] of backup.topics.entries()) {
    const requestedMode = topicContentMode(topic.contentMode);
    const contentMode = requestedMode === "cards" && topicsWithStickyContent.has(topic.id)
      || requestedMode === "stickies" && topicsWithCardContent.has(topic.id)
      ? "both"
      : requestedMode;
    const created = await db.prepare(
      "INSERT INTO topics (user_id, name, color, content_mode, card_view, folder_id, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id",
    ).bind(ownerId, clean(topic.name, 60) || "Untitled topic", clean(topic.color, 16) || "#5b9cf2", contentMode, topicCardView(topic.cardView), topic.folderId === null ? null : folderMap.get(topic.folderId) ?? null, safeOrder(topic.sortOrder, index)).first<{ id: number }>();
    if (created) topicMap.set(topic.id, created.id);
  }

  const stickyStatements = backup.stickies.flatMap((sticky, index) => {
    const topicId = topicMap.get(sticky.topicId);
    return topicId ? [db.prepare(
      "INSERT INTO stickies (user_id, topic_id, content, sort_order) VALUES (?, ?, ?, ?)",
    ).bind(ownerId, topicId, clean(sticky.content, 10000), safeOrder(sticky.sortOrder, index))] : [];
  });
  const cardStatements = backup.cards.flatMap((card, index) => {
    const topicId = topicMap.get(card.topicId);
    return topicId ? [db.prepare(
      "INSERT INTO note_cards (user_id, topic_id, title, content, sort_order) VALUES (?, ?, ?, ?, ?)",
    ).bind(ownerId, topicId, clean(card.title, 200), clean(card.content, 50000), safeOrder(card.sortOrder, index))] : [];
  });
  if (stickyStatements.length) await runInBatches(db, stickyStatements);
  if (cardStatements.length) await runInBatches(db, cardStatements);
}

async function runInBatches(db: D1Database, statements: D1PreparedStatement[]) {
  for (let index = 0; index < statements.length; index += 50) {
    await db.batch(statements.slice(index, index + 50));
  }
}

function validateBackup(value: unknown): NotebookBackup {
  if (!value || typeof value !== "object") throw new Error("Invalid backup file");
  const source = value as Partial<NotebookBackup> & { homeName?: string; homeSortOrder?: number };
  if (!Array.isArray(source.topics) || !Array.isArray(source.stickies) || !Array.isArray(source.cards)) {
    throw new Error("Backup must contain topics, stickies, and cards");
  }
  const folders = Array.isArray(source.folders) ? source.folders : [];
  if (folders.length > 1000 || source.topics.length > 1000 || source.stickies.length > 10000 || source.cards.length > 10000) {
    throw new Error("Backup is too large");
  }
  const imported = { folderModelVersion: 2 as const, folders, topics: source.topics, stickies: source.stickies, cards: source.cards };
  if (source.folderModelVersion === 2) return imported;

  const homeOrder = safeOrder(source.homeSortOrder, 0);
  return {
    ...imported,
    folders: [
      { id: 0, name: clean(source.homeName, 60) || "Home", sortOrder: homeOrder },
      ...folders.map((folder, index) => {
        const sortOrder = safeOrder(folder.sortOrder, index);
        return { ...folder, sortOrder: sortOrder < homeOrder ? sortOrder : sortOrder + 1 };
      }),
    ],
    topics: source.topics.map((topic) => ({ ...topic, folderId: topic.folderId ?? 0 })),
  };
}

function clean(value: unknown, limit: number) {
  return typeof value === "string" ? value.slice(0, limit) : "";
}

function topicContentMode(value: unknown): TopicContentMode {
  return value === "cards" || value === "stickies" ? value : "both";
}

function topicCardView(value: unknown): TopicCardView {
  return value === "grid" ? "grid" : "deck";
}

function numberId(value: unknown) {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 1) throw new Error("Invalid record id");
  return number;
}

function optionalFolderId(value: unknown) {
  return value === null || value === undefined || value === "home" ? null : numberId(value);
}

function safeOrder(value: unknown, fallback: number) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number >= 0 ? number : fallback;
}

function json(value: unknown, status = 200) {
  return Response.json(value, { status, headers: { "Cache-Control": "no-store" } });
}
