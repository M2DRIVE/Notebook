"use client";

import {
  Check, ChevronDown, Folder, FolderPlus, GripHorizontal, Layers3, LayoutGrid, LogOut, MoreHorizontal, PanelLeftClose,
  PanelLeftOpen, Palette, Plus, Settings2, StickyNote, Trash2, Type, X,
} from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import type { CSSProperties, DragEvent, MouseEvent, PointerEvent, UIEvent } from "react";

type TopicContentMode = "both" | "cards" | "stickies";
type TopicCardView = "deck" | "grid";
type FolderGroup = { id: number; name: string; sortOrder: number };
type Topic = { id: number; name: string; color: string; contentMode: TopicContentMode; cardView: TopicCardView; folderId: number | null; sortOrder: number };
type Sticky = { id: number; topicId: number; content: string; sortOrder: number };
type NoteCard = { id: number; topicId: number; title: string; content: string; sortOrder: number };
type NotebookData = { homeName: string; homeSortOrder: number; folders: FolderGroup[]; topics: Topic[]; stickies: Sticky[]; cards: NoteCard[] };
type TopicDraft = Pick<Topic, "name" | "color" | "folderId">;
type DeleteTarget = { kind: "folder"; folder: FolderGroup } | { kind: "topic"; topic: Topic } | { kind: "sticky"; id: number } | { kind: "card"; id: number };

const COLORS = ["#f26b5b", "#4ebc8b", "#5b9cf2", "#b783f4", "#e4a958", "#ec7aa9"];
const TOPIC_LONG_PRESS_MS = 800;
const TOPIC_CLICK_GUARD_MS = 200;
const REORDER_LONG_PRESS_MS = 280;
const LAST_FOLDER_STORAGE_KEY = "notebook:last-folder-id";

function readLastFolderId(): number | null {
  try {
    const folderId = Number(window.localStorage.getItem(LAST_FOLDER_STORAGE_KEY));
    return Number.isSafeInteger(folderId) && folderId > 0 ? folderId : null;
  } catch {
    return null;
  }
}

function rememberFolder(folderId: number | null) {
  try {
    if (folderId === null) window.localStorage.removeItem(LAST_FOLDER_STORAGE_KEY);
    else window.localStorage.setItem(LAST_FOLDER_STORAGE_KEY, String(folderId));
  } catch {
    // Folder navigation still works when browser storage is unavailable.
  }
}

function preventDragSelection(event: Event) {
  event.preventDefault();
}

let dragSelectionLocked = false;

function clearDragSelection() {
  if (!dragSelectionLocked) return;
  const selection = window.getSelection();
  if (selection?.rangeCount) selection.removeAllRanges();
}

function setReorderSelectionLocked(locked: boolean) {
  dragSelectionLocked = locked;
  if (locked) {
    document.addEventListener("selectstart", preventDragSelection, true);
    document.addEventListener("selectionchange", clearDragSelection);
    clearDragSelection();
    requestAnimationFrame(clearDragSelection);
  } else {
    document.removeEventListener("selectstart", preventDragSelection, true);
    document.removeEventListener("selectionchange", clearDragSelection);
  }
}

async function request(action: string, payload: Record<string, unknown> = {}) {
  const response = await fetch("/api/notebook", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, ...payload }),
  });
  if (!response.ok) throw new Error("Unable to save your changes.");
  return response.json();
}

function NotebookLogo() {
  return (
    <svg className="notebook-logo" viewBox="0 0 128 128" aria-hidden="true">
      <rect x="1" y="1" width="126" height="126" rx="26" fill="#0b0d11" stroke="#262b33" strokeWidth="2" />
      <rect x="76" y="8" width="38" height="112" rx="16" fill="#f1f2f2" />
      <rect x="80" y="12" width="5" height="104" rx="2.5" fill="#d7d9dc" />
      <rect x="91" y="19" width="29" height="22" rx="8" fill="#ff6c61" />
      <rect x="91" y="44" width="29" height="22" rx="8" fill="#4fd59c" />
      <rect x="91" y="69" width="29" height="22" rx="8" fill="#5d9df5" />
      <rect x="91" y="94" width="29" height="22" rx="8" fill="#b276f1" />
      <rect x="8" y="7" width="102" height="114" rx="20" fill="#17191e" stroke="#252a32" strokeWidth="2" />
      <path d="M19 8v112" stroke="#101217" strokeWidth="8" opacity=".9" />
      <path d="M25 8v112" stroke="#20232a" strokeWidth="2" opacity=".65" />
      <rect x="31" y="35" width="45" height="16" rx="3" fill="#22262d" />
      <path d="M32 36h43" stroke="#2d323a" strokeLinecap="round" />
    </svg>
  );
}

function SharpGearIcon({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="square" strokeLinejoin="miter" aria-hidden="true">
      <path d="M10 1.5h4l.6 2.6 1.6.7 2.3-1.4 2.1 2.1-1.4 2.3.7 1.6 2.6.6v4l-2.6.6-.7 1.6 1.4 2.3-2.1 2.1-2.3-1.4-1.6.7-.6 2.6h-4l-.6-2.6-1.6-.7-2.3 1.4-2.1-2.1 1.4-2.3-.7-1.6-2.6-.6v-4l2.6-.6.7-1.6-1.4-2.3 2.1-2.1 2.3 1.4 1.6-.7.6-2.6Z" />
      <circle cx="12" cy="12" r="3.25" />
    </svg>
  );
}

export default function NotebookApp() {
  const [data, setData] = useState<NotebookData>({ homeName: "Home", homeSortOrder: 0, folders: [], topics: [], stickies: [], cards: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [activeTopicId, setActiveTopicId] = useState<number | null>(null);
  const [editingTopic, setEditingTopic] = useState<Topic | null>(null);
  const [topicSettingsOpen, setTopicSettingsOpen] = useState(false);
  const [topicColorDraft, setTopicColorDraft] = useState<string | null>(null);
  const [topicColorTargetId, setTopicColorTargetId] = useState<number | null>(null);
  const [topicTitleDraft, setTopicTitleDraft] = useState<string | null>(null);
  const [creatingTopic, setCreatingTopic] = useState<TopicDraft | null>(null);
  const [creatingTopicPending, setCreatingTopicPending] = useState(false);
  const [selectedFolderId, setSelectedFolderId] = useState(readLastFolderId);
  const [folderMenuOpen, setFolderMenuOpen] = useState(false);
  const [folderDrop, setFolderDrop] = useState<{ sourceId: number; targetId: number; left: number; top: number; width: number } | null>(null);
  const folderDrag = useRef<{ pointerId: number; folderId: number; x: number; y: number; rect: DOMRect; active: boolean; timer?: ReturnType<typeof setTimeout> } | null>(null);
  const folderOrderSaving = useRef(false);
  const suppressFolderClickUntil = useRef(0);
  const [folderDraft, setFolderDraft] = useState<{ id: number | null; name: string } | null>(null);
  const [folderPending, setFolderPending] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null);
  const [deletePending, setDeletePending] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [cardIndex, setCardIndex] = useState(0);
  const [, setSaveState] = useState<"saved" | "saving">("saved");
  const [dragX, setDragX] = useState(0);
  const [dragging, setDragging] = useState(false);
  const [swipeOut, setSwipeOut] = useState<-1 | 0 | 1>(0);
  const [swipeDuration, setSwipeDuration] = useState(280);
  const [createdCardId, setCreatedCardId] = useState<number | null>(null);
  const [titleEditors, setTitleEditors] = useState<number[]>([]);
  const [writingCardId, setWritingCardId] = useState<number | null>(null);
  const [writingExpanded, setWritingExpanded] = useState(false);
  const [gridEditorCardId, setGridEditorCardId] = useState<number | null>(null);
  const [gridEditorClosing, setGridEditorClosing] = useState(false);
  const [draggedStickyId, setDraggedStickyId] = useState<number | null>(null);
  const [stickyDropTarget, setStickyDropTarget] = useState<number | null>(null);
  const [draggedGridCardId, setDraggedGridCardId] = useState<number | null>(null);
  const [gridCardDropTarget, setGridCardDropTarget] = useState<number | null>(null);
  const [draggedTopicId, setDraggedTopicId] = useState<number | null>(null);
  const [topicDropTarget, setTopicDropTarget] = useState<number | null>(null);
  const [sidebarMenu, setSidebarMenu] = useState<{ topicId: number; top: number; left: number; opensUp: boolean } | null>(null);
  const [renamingSidebarTopicId, setRenamingSidebarTopicId] = useState<number | null>(null);
  const [sidebarRenameDraft, setSidebarRenameDraft] = useState("");
  const dragStart = useRef({ x: 0, y: 0, time: 0 });
  const dragXRef = useRef(0);
  const cardDragActive = useRef(false);
  const cardGestureAxis = useRef<"pending" | "horizontal" | "vertical">("pending");
  const cardTouchMoveBlocker = useRef<((event: TouchEvent) => void) | null>(null);
  const lockedCardBody = useRef<{
    element: HTMLElement;
    scrollTop: number;
    overflowY: string;
    touchAction: string;
  } | null>(null);
  const cardElements = useRef(new Map<number, HTMLElement>());
  const gridCardElements = useRef(new Map<number, HTMLElement>());
  const gridEditorElement = useRef<HTMLElement | null>(null);
  const gridEditorLayer = useRef<HTMLDivElement | null>(null);
  const gridEditorOrigin = useRef<DOMRect | null>(null);
  const gridEditorAnimations = useRef<Animation[]>([]);
  const stickyElements = useRef(new Map<number, HTMLElement>());
  const stickyPointerDrag = useRef<{ pointerId: number; sourceId: number; targetId: number | null; startX: number; startY: number; active: boolean; timer: ReturnType<typeof setTimeout> | null; element: HTMLElement } | null>(null);
  const gridCardPointerDrag = useRef<{ pointerId: number; sourceId: number; targetId: number | null; startX: number; startY: number; active: boolean; timer: ReturnType<typeof setTimeout> | null; element: HTMLElement } | null>(null);
  const gridCardDragFrame = useRef<number | null>(null);
  const gridCardDragPosition = useRef({ x: 0, y: 0 });
  const suppressGridCardOpenUntil = useRef(0);
  const runningCardAnimations = useRef<Animation[]>([]);
  const writingTransitionTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const keepWritingAfterBlur = useRef(false);
  const cancelTopicTitleEdit = useRef(false);
  const cancelSidebarRename = useRef(false);
  const topicBackOffsetRef = useRef(0);
  const topicBackFrame = useRef<number | null>(null);
  const workspaceShellRef = useRef<HTMLElement | null>(null);
  const topicHomeUnderlayRef = useRef<HTMLElement | null>(null);
  const homeScrollTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const suppressTopicPageClickUntil = useRef(0);
  const topicBackTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const topicBackGesture = useRef<{ pointerId: number; startX: number; startY: number; startTime: number; horizontal: boolean } | null>(null);
  const writingExitGesture = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    shouldExit: boolean;
  } | null>(null);
  const topicPointerDrag = useRef<{
    pointerId: number;
    sourceId: number;
    targetId: number | null;
    startX: number;
    startY: number;
    active: boolean;
    timer: ReturnType<typeof setTimeout> | null;
  } | null>(null);
  const topicTouchMoveBlocker = useRef<((event: TouchEvent) => void) | null>(null);
  const suppressTopicClickUntil = useRef(0);
  const addPointerGesture = useRef<{ pointerId: number; startX: number; startY: number; moved: boolean; element: HTMLButtonElement } | null>(null);
  const approvedAddClick = useRef<{ element: HTMLButtonElement; until: number } | null>(null);
  const blockAddClickUntil = useRef(0);
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/notebook", { cache: "no-store" });
      if (!response.ok) throw new Error("Your notebook could not be opened.");
      const notebook: NotebookData = await response.json();
      setData(notebook);
      setSelectedFolderId((folderId) => notebook.folders.some((folder) => folder.id === folderId) ? folderId : null);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Your notebook could not be opened.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!loading) rememberFolder(selectedFolderId);
  }, [loading, selectedFolderId]);

  useEffect(() => {
    void load();
    const pendingTimers = timers.current;
    return () => {
      pendingTimers.forEach(clearTimeout);
      runningCardAnimations.current.forEach((animation) => animation.cancel());
      runningCardAnimations.current = [];
      gridEditorAnimations.current.forEach((animation) => animation.cancel());
      gridEditorAnimations.current = [];
      if (writingTransitionTimer.current) clearTimeout(writingTransitionTimer.current);
      if (topicBackTimer.current) clearTimeout(topicBackTimer.current);
      if (topicBackFrame.current !== null) cancelAnimationFrame(topicBackFrame.current);
      if (gridCardDragFrame.current !== null) cancelAnimationFrame(gridCardDragFrame.current);
      if (homeScrollTimer.current) clearTimeout(homeScrollTimer.current);
      if (topicTouchMoveBlocker.current) document.removeEventListener("touchmove", topicTouchMoveBlocker.current);
      if (cardTouchMoveBlocker.current) document.removeEventListener("touchmove", cardTouchMoveBlocker.current);
      if (stickyPointerDrag.current?.timer) clearTimeout(stickyPointerDrag.current.timer);
      if (gridCardPointerDrag.current?.timer) clearTimeout(gridCardPointerDrag.current.timer);
      setReorderSelectionLocked(false);
    };
  }, [load]);

  const activeTopic = data.topics.find((topic) => topic.id === activeTopicId) ?? null;
  const folderTopics = useMemo(
    () => data.topics.filter((topic) => topic.folderId === selectedFolderId).sort((a, b) => a.sortOrder - b.sortOrder),
    [data.topics, selectedFolderId],
  );
  const cardView = activeTopic?.cardView ?? "deck";
  const topicStickies = useMemo(
    () => data.stickies.filter((note) => note.topicId === activeTopicId).sort((a, b) => a.sortOrder - b.sortOrder),
    [data.stickies, activeTopicId],
  );
  const topicCards = useMemo(
    () => data.cards.filter((card) => card.topicId === activeTopicId).sort((a, b) => a.sortOrder - b.sortOrder),
    [data.cards, activeTopicId],
  );

  useEffect(() => {
    if (cardIndex >= topicCards.length) setCardIndex(Math.max(0, topicCards.length - 1));
  }, [topicCards.length, cardIndex]);

  useLayoutEffect(() => {
    if (activeTopicId === null) return;
    const workspace = workspaceShellRef.current;
    if (workspace) {
      workspace.scrollTop = 0;
      workspace.scrollLeft = 0;
    }
  }, [activeTopicId]);

  useEffect(() => {
    const resizeBodies = () => {
      cardElements.current.forEach((card) => {
        card.querySelectorAll<HTMLTextAreaElement>(".card-body").forEach(fitCardBody);
      });
    };
    const startedAt = performance.now();
    let frame = 0;
    const followTransition = () => {
      resizeBodies();
      if (performance.now() - startedAt < 430) frame = requestAnimationFrame(followTransition);
    };
    frame = requestAnimationFrame(followTransition);
    return () => cancelAnimationFrame(frame);
  }, [writingCardId, writingExpanded]);

  useEffect(() => {
    if (!writingExpanded || writingCardId === null) return;
    const closeFromOutside = (event: globalThis.PointerEvent) => {
      const card = cardElements.current.get(writingCardId);
      if (card && event.target instanceof Node && !card.contains(event.target)) {
        closeCardWriting(writingCardId);
      }
    };
    document.addEventListener("pointerdown", closeFromOutside);
    return () => document.removeEventListener("pointerdown", closeFromOutside);
  }, [writingCardId, writingExpanded]);

  useLayoutEffect(() => {
    if (gridEditorCardId === null || !gridEditorElement.current || !gridEditorOrigin.current) return;
    const editor = gridEditorElement.current;
    const layer = gridEditorLayer.current;
    const origin = gridEditorOrigin.current;
    const destination = editor.getBoundingClientRect();
    const dx = origin.left - destination.left;
    const dy = origin.top - destination.top;
    const scaleX = origin.width / destination.width;
    const scaleY = origin.height / destination.height;
    const mobile = window.matchMedia("(max-width: 760px)").matches;
    const clipRight = Math.max(0, destination.width - origin.width);
    const clipBottom = Math.max(0, destination.height - origin.height);
    const editorAnimation = mobile
      ? editor.animate([
        { transform: `translate3d(${dx}px, ${dy}px, 0)`, clipPath: `inset(0 ${clipRight}px ${clipBottom}px 0 round 15px)` },
        { transform: "translate3d(0, 0, 0)", clipPath: "inset(0 0 0 0 round 11px)" },
      ], { duration: 280, easing: "cubic-bezier(.2,.82,.28,1)", fill: "both" })
      : editor.animate([
        { transform: `translate3d(${dx}px, ${dy}px, 0) scale(${scaleX}, ${scaleY})`, borderRadius: "15px" },
        { transform: "translate3d(0, 0, 0) scale(1)", borderRadius: "11px" },
      ], { duration: 300, easing: "cubic-bezier(.2,.82,.28,1)", fill: "both" });
    const animations = [editorAnimation];
    if (layer) animations.push(layer.animate([{ backgroundColor: "rgba(2,3,5,0)" }, { backgroundColor: "rgba(2,3,5,.68)" }], { duration: 220, easing: "ease-out", fill: "both" }));
    gridEditorAnimations.current = animations;
    void Promise.allSettled(animations.map((animation) => animation.finished)).then(() => {
      if (gridEditorAnimations.current !== animations) return;
      animations.forEach((animation) => animation.cancel());
      gridEditorAnimations.current = [];
    });
  }, [gridEditorCardId]);

  useEffect(() => {
    if (gridEditorCardId === null) return;
    const closeWithEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeGridCardEditor();
    };
    document.addEventListener("keydown", closeWithEscape);
    return () => document.removeEventListener("keydown", closeWithEscape);
  }, [gridEditorCardId, gridEditorClosing]);

  useEffect(() => {
    if (!sidebarMenu) return;
    const closeSidebarMenu = (event: globalThis.PointerEvent) => {
      const target = event.target;
      if (target instanceof Element && target.closest(".sidebar-topic-menu, .sidebar-topic-actions")) return;
      setSidebarMenu(null);
    };
    document.addEventListener("pointerdown", closeSidebarMenu);
    return () => document.removeEventListener("pointerdown", closeSidebarMenu);
  }, [sidebarMenu]);

  useEffect(() => {
    if (!folderMenuOpen) {
      setFolderDrop(null);
      return;
    }
    const closeFolderMenu = (event: globalThis.PointerEvent) => {
      if (event.target instanceof Element && event.target.closest(".folder-switcher")) return;
      setFolderMenuOpen(false);
    };
    const blockScrollWhileDragging = (event: TouchEvent) => {
      if (folderDrag.current?.active && event.cancelable) event.preventDefault();
    };
    document.addEventListener("pointerdown", closeFolderMenu);
    document.addEventListener("touchmove", blockScrollWhileDragging, { passive: false });
    return () => {
      const drag = folderDrag.current;
      clearTimeout(drag?.timer);
      if (drag?.active) setReorderSelectionLocked(false);
      folderDrag.current = null;
      document.removeEventListener("pointerdown", closeFolderMenu);
      document.removeEventListener("touchmove", blockScrollWhileDragging);
    };
  }, [folderMenuOpen]);

  useEffect(() => {
    if (!writingExpanded || writingCardId === null) return;
    const exitWithEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      keepWritingAfterBlur.current = false;
      const activeElement = document.activeElement;
      if (activeElement instanceof HTMLElement && activeElement.matches(".card-title, .card-body")) {
        activeElement.blur();
      }
      closeCardWriting(writingCardId);
    };
    document.addEventListener("keydown", exitWithEscape);
    return () => document.removeEventListener("keydown", exitWithEscape);
  }, [writingCardId, writingExpanded]);

  function queueSave(key: string, action: string, payload: Record<string, unknown>) {
    const existing = timers.current.get(key);
    if (existing) clearTimeout(existing);
    setSaveState("saving");
    timers.current.set(key, setTimeout(async () => {
      try {
        await request(action, payload);
        setSaveState("saved");
      } catch {
        setError("A change could not be saved. Please try again.");
      }
    }, 550));
  }

  function beginAddPointer(event: PointerEvent<HTMLButtonElement>) {
    if (event.pointerType === "mouse") {
      blockAddClickUntil.current = 0;
      approvedAddClick.current = null;
      return;
    }
    event.stopPropagation();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    event.currentTarget.classList.add("touch-pressed");
    blockAddClickUntil.current = Date.now() + 2000;
    approvedAddClick.current = null;
    addPointerGesture.current = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, moved: false, element: event.currentTarget };
  }

  function moveAddPointer(event: PointerEvent<HTMLButtonElement>) {
    const gesture = addPointerGesture.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    if (Math.hypot(event.clientX - gesture.startX, event.clientY - gesture.startY) > 8) gesture.moved = true;
    const rect = gesture.element.getBoundingClientRect();
    const inside = event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom;
    gesture.element.classList.toggle("touch-pressed", inside);
  }

  function endAddPointer(event: PointerEvent<HTMLButtonElement>) {
    const gesture = addPointerGesture.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    const rect = gesture.element.getBoundingClientRect();
    const releasedInside = event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom;
    gesture.element.classList.remove("touch-pressed");
    if (gesture.element.hasPointerCapture?.(event.pointerId)) gesture.element.releasePointerCapture(event.pointerId);
    approvedAddClick.current = !gesture.moved && releasedInside ? { element: gesture.element, until: Date.now() + 500 } : null;
    addPointerGesture.current = null;
  }

  function cancelAddPointer(event: PointerEvent<HTMLButtonElement>) {
    const gesture = addPointerGesture.current;
    if (gesture?.pointerId !== event.pointerId) return;
    gesture.element.classList.remove("touch-pressed");
    addPointerGesture.current = null;
    approvedAddClick.current = null;
  }

  function runAddClick(event: MouseEvent<HTMLButtonElement>, action: () => void) {
    if (event.detail === 0) {
      blockAddClickUntil.current = 0;
      approvedAddClick.current = null;
      action();
      return;
    }
    const nativeEvent = event.nativeEvent as globalThis.MouseEvent & { pointerType?: string };
    const trackedTouchGesture = Date.now() <= blockAddClickUntil.current;
    const touchGenerated = trackedTouchGesture || nativeEvent.pointerType === "touch" || nativeEvent.pointerType === "pen" || (!nativeEvent.pointerType && window.matchMedia("(pointer: coarse)").matches && event.detail > 0);
    if (touchGenerated) {
      const approved = approvedAddClick.current;
      approvedAddClick.current = null;
      blockAddClickUntil.current = 0;
      if (!approved || approved.element !== event.currentTarget || Date.now() > approved.until) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
    }
    action();
  }

  function createTopic() {
    setCreatingTopic({ name: "New topic", color: COLORS[data.topics.length % COLORS.length], folderId: selectedFolderId });
  }

  async function confirmCreateTopic(draft: TopicDraft) {
    setCreatingTopicPending(true);
    try {
      const { topic } = await request("createTopic", { name: draft.name, color: draft.color, folderId: draft.folderId });
      setData((current) => ({ ...current, topics: [...current.topics, topic] }));
      setCreatingTopic(null);
      setActiveTopicId(topic.id);
      setCardIndex(0);
    } catch { setError("The topic could not be created."); }
    finally { setCreatingTopicPending(false); }
  }

  async function saveTopic(topic: Topic) {
    const previous = data.topics.find((item) => item.id === topic.id);
    const savedTopic = previous && previous.folderId !== topic.folderId
      ? { ...topic, sortOrder: data.topics.filter((item) => item.folderId === topic.folderId && item.id !== topic.id).length }
      : topic;
    setData((current) => ({ ...current, topics: current.topics.map((item) => item.id === savedTopic.id ? savedTopic : item) }));
    setEditingTopic(null);
    if (activeTopicId === savedTopic.id) setSelectedFolderId(savedTopic.folderId);
    setSaveState("saving");
    try {
      await request("updateTopic", { id: savedTopic.id, name: savedTopic.name, color: savedTopic.color, folderId: savedTopic.folderId });
      setSaveState("saved");
    } catch { setError("The topic could not be updated."); }
  }

  async function saveFolder() {
    if (!folderDraft || folderPending) return;
    const name = folderDraft.name.trim();
    if (!name) return;
    setFolderPending(true);
    try {
      if (folderDraft.id === null) {
        const { folder } = await request("createFolder", { name });
        setData((current) => ({ ...current, folders: [...current.folders, folder] }));
        setSelectedFolderId(folder.id);
      } else if (folderDraft.id === 0) {
        await request("updateHomeName", { name });
        setData((current) => ({ ...current, homeName: name }));
      } else {
        await request("updateFolder", { id: folderDraft.id, name });
        setData((current) => ({ ...current, folders: current.folders.map((folder) => folder.id === folderDraft.id ? { ...folder, name } : folder) }));
      }
      setFolderDraft(null);
    } catch {
      setError(folderDraft.id === null ? "The folder could not be created." : "The folder could not be renamed.");
    } finally {
      setFolderPending(false);
    }
  }

  async function removeFolder(folder: FolderGroup) {
    await request("deleteFolder", { id: folder.id });
    setData((current) => ({
      ...current,
      folders: current.folders.filter((item) => item.id !== folder.id),
      topics: current.topics.map((topic) => topic.folderId === folder.id ? { ...topic, folderId: null } : topic),
    }));
    setSelectedFolderId((folderId) => folderId === folder.id ? null : folderId);
    setFolderDraft(null);
  }

  const folderRows = useMemo(() => [
    { id: 0, name: data.homeName, sortOrder: data.homeSortOrder ?? 0 },
    ...data.folders,
  ].sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id), [data.homeName, data.homeSortOrder, data.folders]);

  async function reorderFolders(sourceId: number, targetId: number) {
    if (folderOrderSaving.current || sourceId === targetId) return;
    const previous = folderRows;
    const sourceIndex = previous.findIndex((folder) => folder.id === sourceId);
    const targetIndex = previous.findIndex((folder) => folder.id === targetId);
    if (sourceIndex < 0 || targetIndex < 0) return;

    const ordered = [...previous];
    const [moved] = ordered.splice(sourceIndex, 1);
    ordered.splice(targetIndex, 0, moved);
    folderOrderSaving.current = true;
    setData((current) => ({
      ...current,
      homeSortOrder: ordered.findIndex(({ id }) => id === 0),
      folders: ordered.flatMap((folder, sortOrder) => folder.id === 0 ? [] : [{ ...folder, sortOrder }]),
    }));
    try {
      await request("reorderFolders", { folderIds: ordered.map((folder) => folder.id) });
    } catch {
      const previousOrders = new Map(previous.map((folder) => [folder.id, folder.sortOrder]));
      setData((current) => ({
        ...current,
        homeSortOrder: previousOrders.get(0) ?? 0,
        folders: current.folders
          .map((folder) => ({ ...folder, sortOrder: previousOrders.get(folder.id) ?? folder.sortOrder }))
          .sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id),
      }));
      setError("The folder order could not be saved.");
    } finally {
      folderOrderSaving.current = false;
    }
  }

  function startFolderDrag(event: PointerEvent<HTMLDivElement>, folderId: number) {
    if (event.button !== 0 || !event.isPrimary || folderOrderSaving.current || folderRows.length < 2) return;
    if (!(event.target instanceof Element) || event.target.closest(".folder-dropdown-actions")) return;
    const row = event.currentTarget;
    const drag = { pointerId: event.pointerId, folderId, x: event.clientX, y: event.clientY, rect: row.getBoundingClientRect(), active: false, timer: undefined as ReturnType<typeof setTimeout> | undefined };
    folderDrag.current = drag;
    if (event.pointerType !== "mouse") {
      drag.timer = setTimeout(() => {
        if (folderDrag.current !== drag || !row.isConnected) return;
        activateFolderDrag(row, drag);
        navigator.vibrate?.(18);
      }, REORDER_LONG_PRESS_MS);
    }
  }

  function activateFolderDrag(row: HTMLDivElement, drag: NonNullable<typeof folderDrag.current>) {
    row.setPointerCapture(drag.pointerId);
    drag.active = true;
    setReorderSelectionLocked(true);
    setFolderDrop({ sourceId: drag.folderId, targetId: drag.folderId, left: drag.rect.left, top: drag.rect.top, width: drag.rect.width });
  }

  function folderAtPointer(event: PointerEvent<HTMLDivElement>) {
    const row = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>("[data-folder-order-id]");
    return row && event.currentTarget.parentElement?.contains(row) ? Number(row.dataset.folderOrderId) : null;
  }

  function moveFolderDrag(event: PointerEvent<HTMLDivElement>) {
    const drag = folderDrag.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (!drag.active) {
      if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 6) return;
      if (event.pointerType !== "mouse") {
        clearTimeout(drag.timer);
        folderDrag.current = null;
        return;
      }
      activateFolderDrag(event.currentTarget, drag);
    }
    const targetId = folderAtPointer(event);
    setFolderDrop({
      sourceId: drag.folderId, targetId: targetId ?? drag.folderId, width: drag.rect.width,
      left: drag.rect.left + event.clientX - drag.x, top: drag.rect.top + event.clientY - drag.y,
    });
  }

  function finishFolderDrag(event: PointerEvent<HTMLDivElement>) {
    const drag = folderDrag.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    clearTimeout(drag.timer);
    folderDrag.current = null;
    setFolderDrop(null);
    if (!drag.active) return;
    setReorderSelectionLocked(false);
    suppressFolderClickUntil.current = Date.now() + TOPIC_CLICK_GUARD_MS;
    if (event.type !== "pointerup") return;
    const targetId = folderAtPointer(event);
    if (targetId !== null) void reorderFolders(drag.folderId, targetId);
  }

  function deleteFolder(folder: FolderGroup) {
    if (!data.topics.some((topic) => topic.folderId === folder.id)) {
      void removeFolder(folder).catch(() => setError("The folder could not be deleted."));
      return;
    }
    setFolderDraft(null);
    setDeleteTarget({ kind: "folder", folder });
  }

  async function updateTopicAppearance(topic: Topic) {
    setData((current) => ({ ...current, topics: current.topics.map((item) => item.id === topic.id ? topic : item) }));
    setSaveState("saving");
    try {
      await request("updateTopic", { id: topic.id, name: topic.name, color: topic.color, folderId: topic.folderId });
      setSaveState("saved");
    } catch { setError("The topic could not be updated."); }
  }

  function commitTopicTitle() {
    if (!activeTopic || topicTitleDraft === null) return;
    if (cancelTopicTitleEdit.current) {
      cancelTopicTitleEdit.current = false;
      setTopicTitleDraft(null);
      return;
    }
    const name = topicTitleDraft.trim();
    setTopicTitleDraft(null);
    if (!name || name === activeTopic.name) return;
    void updateTopicAppearance({ ...activeTopic, name });
  }

  function commitTopicColor() {
    const topic = data.topics.find((item) => item.id === topicColorTargetId);
    if (!topic || topicColorDraft === null) return;
    const color = topicColorDraft;
    setTopicColorDraft(null);
    setTopicColorTargetId(null);
    if (color === topic.color) return;
    void updateTopicAppearance({ ...topic, color });
  }

  function openTopicColor(topic: Topic) {
    setSidebarMenu(null);
    setTopicColorTargetId(topic.id);
    setTopicColorDraft(topic.color);
  }

  function closeTopicColor() {
    setTopicColorDraft(null);
    setTopicColorTargetId(null);
  }

  function startSidebarRename(topic: Topic) {
    cancelSidebarRename.current = false;
    setSidebarMenu(null);
    setSidebarRenameDraft(topic.name);
    setRenamingSidebarTopicId(topic.id);
  }

  function finishSidebarRename(topic: Topic) {
    if (renamingSidebarTopicId !== topic.id) return;
    const cancelled = cancelSidebarRename.current;
    cancelSidebarRename.current = false;
    const name = sidebarRenameDraft.trim();
    setRenamingSidebarTopicId(null);
    if (cancelled || !name || name === topic.name) return;
    void updateTopicAppearance({ ...topic, name });
  }

  async function changeCardView(view: TopicCardView) {
    if (!activeTopic || view === activeTopic.cardView) return;
    const previousView = activeTopic.cardView;
    if (writingCardId !== null) closeCardWriting(writingCardId);
    setData((current) => ({ ...current, topics: current.topics.map((topic) => topic.id === activeTopic.id ? { ...topic, cardView: view } : topic) }));
    try {
      await request("updateTopicCardView", { id: activeTopic.id, cardView: view });
    } catch {
      setData((current) => ({ ...current, topics: current.topics.map((topic) => topic.id === activeTopic.id ? { ...topic, cardView: previousView } : topic) }));
      setError("The notecard layout could not be saved.");
    }
  }

  async function changeTopicContentMode(contentMode: TopicContentMode) {
    if (!activeTopic || contentMode === activeTopic.contentMode) return;
    const hasStickyContent = topicStickies.some((sticky) => sticky.content.trim());
    const hasCardContent = topicCards.some((card) => card.title.trim() || card.content.trim());
    if (contentMode === "cards" && hasStickyContent) return;
    if (contentMode === "stickies" && hasCardContent) return;
    const previousMode = activeTopic.contentMode;
    if (writingCardId !== null) closeCardWriting(writingCardId);
    setData((current) => ({
      ...current,
      topics: current.topics.map((topic) => topic.id === activeTopic.id ? { ...topic, contentMode } : topic),
    }));
    setSaveState("saving");
    try {
      await request("updateTopicContentMode", { id: activeTopic.id, contentMode });
      setSaveState("saved");
    } catch {
      setData((current) => ({
        ...current,
        topics: current.topics.map((topic) => topic.id === activeTopic.id ? { ...topic, contentMode: previousMode } : topic),
      }));
      setError("The topic content setting could not be saved.");
    }
  }

  function toggleSidebarTopicMenu(event: MouseEvent<HTMLButtonElement>, topicId: number) {
    if (sidebarMenu?.topicId === topicId) {
      setSidebarMenu(null);
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const menuWidth = 132;
    const menuHeight = 114;
    const opensUp = rect.bottom + menuHeight + 10 > window.innerHeight;
    setSidebarMenu({
      topicId,
      top: opensUp ? rect.top - 6 : rect.bottom + 6,
      left: Math.min(rect.right + 8, window.innerWidth - menuWidth - 10),
      opensUp,
    });
  }

  async function saveTopicOrder(topicIds: number[], folderId: number | null) {
    try {
      await request("reorderTopics", { topicIds, folderId });
    } catch {
      setError("The topic order could not be saved.");
      void load();
    }
  }

  function topicRects() {
    const rects = new Map<number, DOMRect>();
    document.querySelectorAll<HTMLElement>("[data-topic-id]").forEach((element) => {
      const id = Number(element.dataset.topicId);
      if (Number.isSafeInteger(id)) rects.set(id, element.getBoundingClientRect());
    });
    return rects;
  }

  function animateTopicReflow(before: Map<number, DOMRect>) {
    requestAnimationFrame(() => requestAnimationFrame(() => {
      document.querySelectorAll<HTMLElement>("[data-topic-id]").forEach((element) => {
        const id = Number(element.dataset.topicId);
        const previous = before.get(id);
        if (!previous) return;
        const next = element.getBoundingClientRect();
        const x = previous.left - next.left;
        const y = previous.top - next.top;
        if (!x && !y) return;
        element.animate(
          [{ transform: `translate3d(${x}px, ${y}px, 0)` }, { transform: "translate3d(0, 0, 0)" }],
          { duration: 280, easing: "cubic-bezier(.2,.85,.25,1)" },
        );
      });
    }));
  }

  function beginTopicDrag(event: DragEvent<HTMLButtonElement>, topicId: number) {
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", String(topicId));
    suppressTopicClickUntil.current = Date.now() + TOPIC_CLICK_GUARD_MS;
    setDraggedTopicId(topicId);
  }

  function enterTopicDropZone(event: DragEvent<HTMLButtonElement>, targetId: number) {
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    if (targetId !== draggedTopicId) setTopicDropTarget(targetId);
  }

  function moveTopic(sourceId: number, targetId: number) {
    if (!Number.isSafeInteger(sourceId) || sourceId === targetId) {
      setDraggedTopicId(null);
      setTopicDropTarget(null);
      return;
    }
    const source = data.topics.find((topic) => topic.id === sourceId);
    const target = data.topics.find((topic) => topic.id === targetId);
    if (!source || !target || source.folderId !== target.folderId) return;
    const group = data.topics.filter((topic) => topic.folderId === source.folderId).sort((a, b) => a.sortOrder - b.sortOrder);
    const sourceIndex = group.findIndex((topic) => topic.id === sourceId);
    const targetIndex = group.findIndex((topic) => topic.id === targetId);
    if (sourceIndex < 0 || targetIndex < 0) return;
    const before = topicRects();
    const ordered = [...group];
    const [moved] = ordered.splice(sourceIndex, 1);
    ordered.splice(targetIndex, 0, moved);
    const reordered = ordered.map((topic, sortOrder) => ({ ...topic, sortOrder }));
    setData((current) => ({ ...current, topics: current.topics.map((topic) => reordered.find((item) => item.id === topic.id) ?? topic) }));
    setDraggedTopicId(null);
    setTopicDropTarget(null);
    animateTopicReflow(before);
    void saveTopicOrder(reordered.map((topic) => topic.id), source.folderId);
  }

  function dropTopic(event: DragEvent<HTMLButtonElement>, targetId: number) {
    event.preventDefault();
    suppressTopicClickUntil.current = Date.now() + TOPIC_CLICK_GUARD_MS;
    moveTopic(Number(event.dataTransfer.getData("text/plain") || draggedTopicId), targetId);
  }

  function removeTopicTouchMoveBlocker() {
    if (!topicTouchMoveBlocker.current) return;
    document.removeEventListener("touchmove", topicTouchMoveBlocker.current);
    topicTouchMoveBlocker.current = null;
  }

  function topicAtPoint(x: number, y: number) {
    const element = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-topic-id]");
    const id = Number(element?.dataset.topicId);
    return Number.isSafeInteger(id) ? id : null;
  }

  function beginTopicPointerDrag(event: PointerEvent<HTMLButtonElement>, topicId: number) {
    if (event.pointerType === "mouse" || !event.isPrimary) return;
    const button = event.currentTarget;
    removeTopicTouchMoveBlocker();
    topicTouchMoveBlocker.current = (touchEvent) => {
      if (topicPointerDrag.current?.active) touchEvent.preventDefault();
    };
    document.addEventListener("touchmove", topicTouchMoveBlocker.current, { passive: false });
    button.setPointerCapture?.(event.pointerId);
    const drag = {
      pointerId: event.pointerId,
      sourceId: topicId,
      targetId: null,
      startX: event.clientX,
      startY: event.clientY,
      active: false,
      timer: null as ReturnType<typeof setTimeout> | null,
    };
    drag.timer = setTimeout(() => {
      drag.active = true;
      suppressTopicClickUntil.current = Date.now() + TOPIC_CLICK_GUARD_MS;
      setDraggedTopicId(topicId);
      navigator.vibrate?.(18);
    }, TOPIC_LONG_PRESS_MS);
    topicPointerDrag.current = drag;
  }

  function moveTopicPointerDrag(event: PointerEvent<HTMLButtonElement>) {
    const drag = topicPointerDrag.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (!drag.active) {
      if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) > 10) {
        if (drag.timer) clearTimeout(drag.timer);
        topicPointerDrag.current = null;
        removeTopicTouchMoveBlocker();
      }
      return;
    }
    event.preventDefault();
    const targetId = topicAtPoint(event.clientX, event.clientY);
    drag.targetId = targetId !== drag.sourceId ? targetId : null;
    setTopicDropTarget(drag.targetId);
  }

  function endTopicPointerDrag(event: PointerEvent<HTMLButtonElement>) {
    const drag = topicPointerDrag.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (drag.timer) clearTimeout(drag.timer);
    const targetId = topicAtPoint(event.clientX, event.clientY) ?? drag.targetId;
    topicPointerDrag.current = null;
    removeTopicTouchMoveBlocker();
    if (drag.active) {
      event.preventDefault();
      event.stopPropagation();
      suppressTopicClickUntil.current = Date.now() + TOPIC_CLICK_GUARD_MS;
      if (targetId && targetId !== drag.sourceId) moveTopic(drag.sourceId, targetId);
      else finishTopicDrag();
      return;
    }
    finishTopicDrag();
  }

  function cancelTopicPointerDrag(event: PointerEvent<HTMLButtonElement>) {
    const drag = topicPointerDrag.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (drag.timer) clearTimeout(drag.timer);
    topicPointerDrag.current = null;
    removeTopicTouchMoveBlocker();
    if (drag.active) suppressTopicClickUntil.current = Date.now() + TOPIC_CLICK_GUARD_MS;
    finishTopicDrag();
  }

  function finishTopicDrag() {
    setDraggedTopicId(null);
    setTopicDropTarget(null);
  }

  function openTopic(topicId: number) {
    if (Date.now() < suppressTopicClickUntil.current) return;
    setSidebarMenu(null);
    setGridEditorCardId(null);
    setActiveTopicId(topicId);
    setCardIndex(0);
  }

  function handleHomeScroll(event: UIEvent<HTMLElement>) {
    const home = event.currentTarget;
    const indicator = home.querySelector<HTMLElement>(".home-scroll-indicator");
    if (!indicator || home.scrollHeight <= home.clientHeight) return;
    const trackHeight = Math.max(1, home.clientHeight - 78);
    const thumbHeight = Math.max(28, trackHeight * (home.clientHeight / home.scrollHeight));
    const scrollRange = Math.max(1, home.scrollHeight - home.clientHeight);
    const thumbTop = (home.scrollTop / scrollRange) * (trackHeight - thumbHeight);
    indicator.style.setProperty("--home-scroll-thumb-height", `${thumbHeight}px`);
    indicator.style.setProperty("--home-scroll-thumb-top", `${thumbTop}px`);
    home.classList.add("is-scrolling");
    if (homeScrollTimer.current) clearTimeout(homeScrollTimer.current);
    homeScrollTimer.current = setTimeout(() => {
      home.classList.remove("is-scrolling");
      homeScrollTimer.current = null;
    }, 350);
  }

  function startTopicBackSwipe(event: PointerEvent<HTMLElement>) {
    if (event.pointerType === "mouse" || !window.matchMedia("(max-width: 760px)").matches) return;
    const target = event.target as HTMLElement;
    if (target.closest(".dialog-backdrop, .note-card, .grid-writing-layer, .notecard-grid-drag-zone, .sticky-drag-zone")) return;
    topicBackGesture.current = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, startTime: performance.now(), horizontal: false };
    topicBackOffsetRef.current = 0;
  }

  function moveTopicBackSwipe(event: PointerEvent<HTMLElement>) {
    const gesture = topicBackGesture.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    const dx = event.clientX - gesture.startX;
    const dy = event.clientY - gesture.startY;
    if (!gesture.horizontal) {
      if (Math.hypot(dx, dy) < 9) return;
      if (dx <= 0 || dx < Math.abs(dy) * 1.08) {
        topicBackGesture.current = null;
        return;
      }
      gesture.horizontal = true;
      setReorderSelectionLocked(true);
      event.currentTarget.setPointerCapture(event.pointerId);
      topicHomeUnderlayRef.current?.classList.remove("is-topic-back-settling", "is-topic-back-leaving");
      topicHomeUnderlayRef.current?.classList.add("is-topic-back-dragging");
    }
    event.preventDefault();
    const offset = Math.min(window.innerWidth, Math.max(0, dx));
    topicBackOffsetRef.current = offset;
    if (topicBackFrame.current === null) {
      topicBackFrame.current = requestAnimationFrame(() => {
        const homeSurface = topicHomeUnderlayRef.current;
        if (homeSurface) homeSurface.style.transform = `translate3d(${topicBackOffsetRef.current - window.innerWidth}px, 0, 0)`;
        topicBackFrame.current = null;
      });
    }
  }

  function finishTopicBackSwipe(event: PointerEvent<HTMLElement>) {
    const gesture = topicBackGesture.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    if (topicBackFrame.current !== null) {
      cancelAnimationFrame(topicBackFrame.current);
      topicBackFrame.current = null;
    }
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    topicBackGesture.current = null;
    if (gesture.horizontal) setReorderSelectionLocked(false);
    const elapsed = Math.max(1, performance.now() - gesture.startTime);
    const velocity = topicBackOffsetRef.current / elapsed;
    const shouldLeave = gesture.horizontal && (topicBackOffsetRef.current > Math.min(72, window.innerWidth * .18) || velocity > .5);
    if (gesture.horizontal) suppressTopicPageClickUntil.current = Date.now() + 350;
    const homeSurface = topicHomeUnderlayRef.current;
    homeSurface?.classList.remove("is-topic-back-dragging");
    if (!shouldLeave) {
      homeSurface?.classList.add("is-topic-back-settling");
      topicBackOffsetRef.current = 0;
      homeSurface?.style.removeProperty("transform");
      if (topicBackTimer.current) clearTimeout(topicBackTimer.current);
      topicBackTimer.current = setTimeout(() => {
        homeSurface?.classList.remove("is-topic-back-settling");
        topicBackTimer.current = null;
      }, 200);
      return;
    }
    homeSurface?.classList.add("is-topic-back-leaving");
    homeSurface?.style.removeProperty("transform");
    if (topicBackTimer.current) clearTimeout(topicBackTimer.current);
    topicBackTimer.current = setTimeout(() => {
      const activeElement = document.activeElement;
      if (activeElement instanceof HTMLElement) activeElement.blur();
      if (writingTransitionTimer.current) clearTimeout(writingTransitionTimer.current);
      writingTransitionTimer.current = null;
      setWritingExpanded(false);
      setWritingCardId(null);
      setGridEditorCardId(null);
      setActiveTopicId(null);
      topicBackOffsetRef.current = 0;
      topicBackTimer.current = null;
    }, 200);
  }

  function cancelTopicBackSwipe(event: PointerEvent<HTMLElement>) {
    if (topicBackGesture.current?.pointerId !== event.pointerId) return;
    if (topicBackFrame.current !== null) {
      cancelAnimationFrame(topicBackFrame.current);
      topicBackFrame.current = null;
    }
    topicBackGesture.current = null;
    setReorderSelectionLocked(false);
    topicHomeUnderlayRef.current?.classList.remove("is-topic-back-dragging");
    topicHomeUnderlayRef.current?.classList.add("is-topic-back-settling");
    topicBackOffsetRef.current = 0;
    topicHomeUnderlayRef.current?.style.removeProperty("transform");
    if (topicBackTimer.current) clearTimeout(topicBackTimer.current);
    topicBackTimer.current = setTimeout(() => {
      topicHomeUnderlayRef.current?.classList.remove("is-topic-back-settling");
      topicBackTimer.current = null;
    }, 200);
  }

  async function removeTopic(topic: Topic) {
    const siblingTopics = data.topics.filter((item) => item.folderId === topic.folderId).sort((a, b) => a.sortOrder - b.sortOrder);
    const deletedIndex = siblingTopics.findIndex((item) => item.id === topic.id);
    const adjacentTopicId = deletedIndex > 0
      ? siblingTopics[deletedIndex - 1]?.id ?? null
      : siblingTopics[deletedIndex + 1]?.id ?? null;
    await request("deleteTopic", { id: topic.id });
    setData((current) => ({
      ...current,
      topics: current.topics.filter((item) => item.id !== topic.id),
      stickies: current.stickies.filter((item) => item.topicId !== topic.id),
      cards: current.cards.filter((item) => item.topicId !== topic.id),
    }));
    setEditingTopic(null);
    if (activeTopicId === topic.id) {
      setActiveTopicId(adjacentTopicId);
      setCardIndex(0);
    }
  }

  function deleteTopic(topic: Topic) {
    const hasContent = data.stickies.some((note) => note.topicId === topic.id && Boolean(note.content.trim()))
      || data.cards.some((card) => card.topicId === topic.id && Boolean(card.title.trim() || card.content.trim()));
    if (!hasContent) {
      void removeTopic(topic).catch(() => setError("The topic could not be deleted."));
      return;
    }
    setDeleteTarget({ kind: "topic", topic });
  }

  async function createSticky() {
    if (!activeTopic) return;
    try {
      const { sticky } = await request("createSticky", { topicId: activeTopic.id });
      setData((current) => ({ ...current, stickies: [...current.stickies, sticky] }));
    } catch { setError("The sticky note could not be created."); }
  }

  function updateSticky(id: number, content: string) {
    setData((current) => ({ ...current, stickies: current.stickies.map((note) => note.id === id ? { ...note, content } : note) }));
    queueSave(`sticky-${id}`, "updateSticky", { id, content });
  }

  function deleteSticky(id: number) {
    const sticky = data.stickies.find((note) => note.id === id);
    if (sticky && !sticky.content.trim()) {
      void request("deleteSticky", { id })
        .then(() => setData((current) => ({ ...current, stickies: current.stickies.filter((note) => note.id !== id) })))
        .catch(() => setError("The sticky note could not be deleted."));
      return;
    }
    setDeleteTarget({ kind: "sticky", id });
  }

  function beginStickyPointerDrag(event: PointerEvent<HTMLButtonElement>, stickyId: number) {
    if (stickyPointerDrag.current) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    const element = stickyElements.current.get(stickyId);
    if (!element) return;
    setReorderSelectionLocked(true);
    const drag = { pointerId: event.pointerId, sourceId: stickyId, targetId: null as number | null, startX: event.clientX, startY: event.clientY, active: false, timer: null as ReturnType<typeof setTimeout> | null, element };
    const activate = () => {
      if (stickyPointerDrag.current !== drag) return;
      drag.active = true;
      drag.timer = null;
      setDraggedStickyId(stickyId);
      element.classList.add("dragging");
    };
    stickyPointerDrag.current = drag;
    if (event.pointerType === "mouse") activate();
    else drag.timer = setTimeout(activate, REORDER_LONG_PRESS_MS);
  }

  function moveStickyPointerDrag(event: PointerEvent<HTMLButtonElement>) {
    const drag = stickyPointerDrag.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    if (!drag.active) {
      if (Math.hypot(dx, dy) > 9) {
        if (drag.timer) clearTimeout(drag.timer);
        stickyPointerDrag.current = null;
        setReorderSelectionLocked(false);
        if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
      }
      return;
    }
    event.preventDefault();
    drag.element.style.transform = `translate3d(${dx}px, ${dy}px, 0) scale(1.035)`;
    const target = document.elementsFromPoint(event.clientX, event.clientY)
      .map((element) => element.closest<HTMLElement>(".sticky-card"))
      .find((element) => element && Number(element.dataset.stickyId) !== drag.sourceId);
    const targetId = Number(target?.dataset.stickyId);
    drag.targetId = Number.isSafeInteger(targetId) && targetId !== drag.sourceId ? targetId : null;
    setStickyDropTarget(drag.targetId);
  }

  function endStickyPointerDrag(event: PointerEvent<HTMLButtonElement>) {
    const drag = stickyPointerDrag.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (drag.timer) clearTimeout(drag.timer);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    stickyPointerDrag.current = null;
    setReorderSelectionLocked(false);
    drag.element.classList.remove("dragging");
    drag.element.style.removeProperty("transform");
    const targetId = drag.targetId;
    setDraggedStickyId(null);
    setStickyDropTarget(null);
    if (drag.active && targetId !== null) reorderSticky(drag.sourceId, targetId);
  }

  function cancelStickyPointerDrag(event: PointerEvent<HTMLButtonElement>) {
    const drag = stickyPointerDrag.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (drag.timer) clearTimeout(drag.timer);
    stickyPointerDrag.current = null;
    setReorderSelectionLocked(false);
    drag.element.classList.remove("dragging");
    drag.element.style.removeProperty("transform");
    setDraggedStickyId(null);
    setStickyDropTarget(null);
  }

  function reorderSticky(sourceId: number, targetId: number) {
    if (!activeTopic) return;
    const sourceIndex = topicStickies.findIndex((sticky) => sticky.id === sourceId);
    const targetIndex = topicStickies.findIndex((sticky) => sticky.id === targetId);
    if (sourceIndex < 0 || targetIndex < 0 || sourceIndex === targetIndex) return;
    const before = new Map<number, DOMRect>();
    stickyElements.current.forEach((element, id) => before.set(id, element.getBoundingClientRect()));
    const ordered = [...topicStickies];
    const [moved] = ordered.splice(sourceIndex, 1);
    ordered.splice(targetIndex, 0, moved);
    const reordered = ordered.map((sticky, sortOrder) => ({ ...sticky, sortOrder }));
    flushSync(() => setData((current) => ({ ...current, stickies: current.stickies.map((sticky) => reordered.find((item) => item.id === sticky.id) ?? sticky) })));
    requestAnimationFrame(() => {
      stickyElements.current.forEach((element, id) => {
        const previous = before.get(id);
        if (!previous) return;
        const next = element.getBoundingClientRect();
        const dx = previous.left - next.left;
        const dy = previous.top - next.top;
        if (dx || dy) element.animate([{ transform: `translate3d(${dx}px, ${dy}px, 0)` }, { transform: "translate3d(0, 0, 0)" }], { duration: 280, easing: "cubic-bezier(.2,.82,.28,1)" });
      });
    });
    void request("reorderStickies", { topicId: activeTopic.id, stickyIds: reordered.map((sticky) => sticky.id) }).catch(() => setError("The sticky-note order could not be saved."));
  }

  function beginGridCardPointerDrag(event: PointerEvent<HTMLButtonElement>, cardId: number) {
    if (gridCardPointerDrag.current) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    const element = gridCardElements.current.get(cardId);
    if (!element) return;
    setReorderSelectionLocked(true);
    const drag = { pointerId: event.pointerId, sourceId: cardId, targetId: null as number | null, startX: event.clientX, startY: event.clientY, active: false, timer: null as ReturnType<typeof setTimeout> | null, element };
    const activate = () => {
      if (gridCardPointerDrag.current !== drag) return;
      drag.active = true;
      drag.timer = null;
      setDraggedGridCardId(cardId);
      element.classList.add("dragging");
    };
    gridCardPointerDrag.current = drag;
    if (event.pointerType === "mouse") activate();
    else drag.timer = setTimeout(activate, REORDER_LONG_PRESS_MS);
  }

  function moveGridCardPointerDrag(event: PointerEvent<HTMLButtonElement>) {
    const drag = gridCardPointerDrag.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    if (!drag.active) {
      if (Math.hypot(dx, dy) > 9) {
        if (drag.timer) clearTimeout(drag.timer);
        gridCardPointerDrag.current = null;
        setReorderSelectionLocked(false);
        if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
      }
      return;
    }
    event.preventDefault();
    gridCardDragPosition.current = { x: dx, y: dy };
    if (gridCardDragFrame.current === null) {
      gridCardDragFrame.current = requestAnimationFrame(() => {
        gridCardDragFrame.current = null;
        if (gridCardPointerDrag.current !== drag || !drag.active) return;
        const position = gridCardDragPosition.current;
        drag.element.style.transform = `translate3d(${position.x}px, ${position.y}px, 0)`;
      });
    }
    const target = document.elementsFromPoint(event.clientX, event.clientY)
      .map((element) => element.closest<HTMLElement>(".notecard-grid-card"))
      .find((element) => element && Number(element.dataset.cardId) !== drag.sourceId);
    const targetId = Number(target?.dataset.cardId);
    drag.targetId = Number.isSafeInteger(targetId) && targetId !== drag.sourceId ? targetId : null;
    setGridCardDropTarget(drag.targetId);
  }

  function endGridCardPointerDrag(event: PointerEvent<HTMLButtonElement>) {
    const drag = gridCardPointerDrag.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (drag.timer) clearTimeout(drag.timer);
    if (gridCardDragFrame.current !== null) cancelAnimationFrame(gridCardDragFrame.current);
    gridCardDragFrame.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    gridCardPointerDrag.current = null;
    setReorderSelectionLocked(false);
    drag.element.classList.remove("dragging");
    drag.element.style.removeProperty("transform");
    const targetId = drag.targetId;
    setDraggedGridCardId(null);
    setGridCardDropTarget(null);
    if (drag.active) suppressGridCardOpenUntil.current = Date.now() + 250;
    if (drag.active && targetId !== null) reorderGridCard(drag.sourceId, targetId);
  }

  function cancelGridCardPointerDrag(event: PointerEvent<HTMLButtonElement>) {
    const drag = gridCardPointerDrag.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (drag.timer) clearTimeout(drag.timer);
    if (gridCardDragFrame.current !== null) cancelAnimationFrame(gridCardDragFrame.current);
    gridCardDragFrame.current = null;
    gridCardPointerDrag.current = null;
    setReorderSelectionLocked(false);
    drag.element.classList.remove("dragging");
    drag.element.style.removeProperty("transform");
    setDraggedGridCardId(null);
    setGridCardDropTarget(null);
  }

  function reorderGridCard(sourceId: number, targetId: number) {
    if (!activeTopic) return;
    const sourceIndex = topicCards.findIndex((card) => card.id === sourceId);
    const targetIndex = topicCards.findIndex((card) => card.id === targetId);
    if (sourceIndex < 0 || targetIndex < 0 || sourceIndex === targetIndex) return;
    const before = new Map<number, DOMRect>();
    gridCardElements.current.forEach((element, id) => before.set(id, element.getBoundingClientRect()));
    const ordered = [...topicCards];
    const [moved] = ordered.splice(sourceIndex, 1);
    ordered.splice(targetIndex, 0, moved);
    const reordered = ordered.map((card, sortOrder) => ({ ...card, sortOrder }));
    flushSync(() => setData((current) => ({ ...current, cards: current.cards.map((card) => reordered.find((item) => item.id === card.id) ?? card) })));
    requestAnimationFrame(() => {
      gridCardElements.current.forEach((element, id) => {
        const previous = before.get(id);
        if (!previous) return;
        const next = element.getBoundingClientRect();
        const dx = previous.left - next.left;
        const dy = previous.top - next.top;
        if (dx || dy) element.animate([{ transform: `translate3d(${dx}px, ${dy}px, 0)` }, { transform: "translate3d(0, 0, 0)" }], { duration: 280, easing: "cubic-bezier(.2,.82,.28,1)" });
      });
    });
    void request("reorderCards", { topicId: activeTopic.id, cardIds: reordered.map((card) => card.id) }).catch(() => setError("The notecard order could not be saved."));
  }

  async function createCard() {
    if (!activeTopic) return;
    try {
      const { card } = await request("createCard", { topicId: activeTopic.id });
      setData((current) => ({ ...current, cards: [...current.cards, card] }));
      setCardIndex(topicCards.length);
      setCreatedCardId(card.id);
    } catch { setError("The notecard could not be created."); }
  }

  function updateCard(id: number, updates: Partial<Pick<NoteCard, "title" | "content">>) {
    setData((current) => ({ ...current, cards: current.cards.map((card) => card.id === id ? { ...card, ...updates } : card) }));
    queueSave(`card-${id}`, "updateCard", { id, ...updates });
  }

  function deleteCard(id: number) {
    const card = data.cards.find((item) => item.id === id);
    if (card && !card.title.trim() && !card.content.trim()) {
      void request("deleteCard", { id })
        .then(() => setData((current) => ({ ...current, cards: current.cards.filter((item) => item.id !== id) })))
        .catch(() => setError("The notecard could not be deleted."));
      return;
    }
    setDeleteTarget({ kind: "card", id });
  }

  async function confirmDelete() {
    if (!deleteTarget || deletePending) return;
    const target = deleteTarget;
    setDeletePending(true);
    try {
      if (target.kind === "folder") {
        await removeFolder(target.folder);
      } else if (target.kind === "topic") {
        await removeTopic(target.topic);
      } else if (target.kind === "sticky") {
        await request("deleteSticky", { id: target.id });
        setData((current) => ({ ...current, stickies: current.stickies.filter((note) => note.id !== target.id) }));
      } else {
        await request("deleteCard", { id: target.id });
        setData((current) => ({ ...current, cards: current.cards.filter((card) => card.id !== target.id) }));
      }
      setDeleteTarget(null);
    } catch {
      setError(target.kind === "folder" ? "The folder could not be deleted." : target.kind === "topic" ? "The topic could not be deleted." : target.kind === "sticky" ? "The sticky note could not be deleted." : "The notecard could not be deleted.");
    } finally {
      setDeletePending(false);
    }
  }

  function changeCard(direction: -1 | 1, fromDrag = false, duration = 280) {
    if (swipeOut || (dragging && !fromDrag)) return;
    if (topicCards.length < 2) { dragXRef.current = 0; setDragX(0); return; }
    const target = (cardIndex + direction + topicCards.length) % topicCards.length;
    const currentCard = topicCards[cardIndex];
    const targetCard = topicCards[target];
    const outgoing = cardElements.current.get(currentCard.id);
    const incoming = cardElements.current.get(targetCard.id);
    if (!outgoing || !incoming) {
      setCardIndex(target);
      dragXRef.current = 0;
      setDragX(0);
      return;
    }

    runningCardAnimations.current.forEach((animation) => animation.cancel());
    const outgoingStyle = getComputedStyle(outgoing);
    const incomingStyle = getComputedStyle(incoming);
    const outgoingBody = outgoing.querySelector<HTMLElement>(".card-body-scroll");
    const needsSwipeClone = Boolean(outgoingBody && outgoingBody.scrollHeight > outgoingBody.clientHeight + 1);
    let outgoingClone: HTMLElement | null = null;
    let outgoingClip: HTMLElement | null = null;
    let outgoingVisual = outgoing;
    if (needsSwipeClone) {
      const deckRect = outgoing.parentElement?.getBoundingClientRect();
      const outgoingRect = outgoing.getBoundingClientRect();
      const workspaceRect = outgoing.closest<HTMLElement>(".workspace-main")?.getBoundingClientRect();
      const clipLeft = workspaceRect?.left ?? 0;
      outgoingClip = document.createElement("div");
      outgoingClip.setAttribute("aria-hidden", "true");
      outgoingClip.style.position = "fixed";
      outgoingClip.style.inset = "0";
      outgoingClip.style.overflow = "hidden";
      outgoingClip.style.clipPath = `inset(0 0 0 ${clipLeft}px)`;
      outgoingClip.style.setProperty("-webkit-clip-path", `inset(0 0 0 ${clipLeft}px)`);
      outgoingClip.style.pointerEvents = "none";
      outgoingClip.style.zIndex = "100";
      outgoingClip.style.contain = "paint";
      outgoingClone = outgoing.cloneNode(true) as HTMLElement;
      outgoingClone.setAttribute("aria-hidden", "true");
      outgoingClone.style.pointerEvents = "none";
      outgoingClone.style.transition = "none";
      outgoingClone.style.transform = outgoingStyle.transform;
      outgoingClone.style.opacity = outgoingStyle.opacity;
      outgoingClone.style.position = "absolute";
      outgoingClone.style.inset = "auto";
      outgoingClone.style.top = `${deckRect?.top ?? outgoingRect.top}px`;
      outgoingClone.style.left = `${deckRect?.left ?? outgoingRect.left}px`;
      outgoingClone.style.width = `${deckRect?.width ?? outgoingRect.width}px`;
      outgoingClone.style.height = `${deckRect?.height ?? outgoingRect.height}px`;
      outgoingClone.style.margin = "0";
      outgoingClone.style.zIndex = "1";
      const sourceFields = outgoing.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea");
      const clonedFields = outgoingClone.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea");
      sourceFields.forEach((field, index) => {
        const clone = clonedFields[index];
        if (!clone) return;
        const snapshot = document.createElement("div");
        snapshot.className = `${clone.className} swipe-field-snapshot`;
        snapshot.textContent = field.value || "\u00a0";
        snapshot.style.cssText = clone.style.cssText;
        if (field instanceof HTMLTextAreaElement) {
          snapshot.style.height = field.style.height || `${field.scrollHeight}px`;
        }
        clone.replaceWith(snapshot);
      });
      outgoingClip.appendChild(outgoingClone);
      document.body.appendChild(outgoingClip);
      const sourceScrollers = outgoing.querySelectorAll<HTMLElement>(".card-body-scroll");
      const clonedScrollers = outgoingClone.querySelectorAll<HTMLElement>(".card-body-scroll");
      sourceScrollers.forEach((scroller, index) => {
        if (clonedScrollers[index]) clonedScrollers[index].scrollTop = scroller.scrollTop;
      });
      void outgoingClone.offsetWidth;
      outgoing.style.transition = "none";
      outgoingVisual = outgoingClone;
    }
    const secondCard = topicCards[(target + direction + topicCards.length) % topicCards.length];
    const thirdCard = topicCards[(target + direction * 2 + topicCards.length) % topicCards.length];
    const secondLayer = cardElements.current.get(secondCard.id);
    const thirdLayer = cardElements.current.get(thirdCard.id);
    const travel = Math.max(window.innerWidth, outgoing.getBoundingClientRect().width * 1.35);
    const endX = direction === 1 ? -travel : travel;
    const easing = "cubic-bezier(.2,.76,.24,1)";
    const outgoingKeyframes: Keyframe[] = [
      { transform: outgoingStyle.transform, opacity: Number(outgoingStyle.opacity) },
      { transform: `translate3d(${endX}px, 0, 0) rotate(${direction === 1 ? -13 : 13}deg)`, opacity: 0 },
    ];
    const outgoingAnimation = outgoingVisual.animate(outgoingKeyframes, { duration, easing, fill: "both" });
    const originalOutgoingAnimation = outgoingClone
      ? outgoing.animate(outgoingKeyframes, { duration, easing, fill: "both" })
      : null;
    const incomingAnimation = incoming.animate([
      { transform: incomingStyle.transform, opacity: Number(incomingStyle.opacity) },
      { transform: "translate3d(0, 0, 0) scale(1) rotate(0deg)", opacity: 1 },
    ], { duration, easing, fill: "both" });
    const layerAnimations: Animation[] = [];
    if (secondLayer && secondLayer !== outgoing && secondLayer !== incoming) {
      const style = getComputedStyle(secondLayer);
      layerAnimations.push(secondLayer.animate([
        { transform: style.transform, opacity: Number(style.opacity) },
        { transform: "translate3d(15px, 14px, 0) scale(.96) rotate(1deg)", opacity: .66 },
      ], { duration, easing, fill: "both" }));
    }
    if (thirdLayer && thirdLayer !== outgoing && thirdLayer !== incoming && thirdLayer !== secondLayer) {
      const style = getComputedStyle(thirdLayer);
      layerAnimations.push(thirdLayer.animate([
        { transform: style.transform, opacity: Number(style.opacity) },
        { transform: "translate3d(26px, 27px, 0) scale(.92) rotate(2deg)", opacity: .34 },
      ], { duration, easing, fill: "both" }));
    }
    const animations = [outgoingAnimation, ...(originalOutgoingAnimation ? [originalOutgoingAnimation] : []), incomingAnimation, ...layerAnimations];
    runningCardAnimations.current = animations;
    setSwipeDuration(duration);
    setSwipeOut(direction);
    void Promise.allSettled(animations.map((animation) => animation.finished)).then(() => {
      if (runningCardAnimations.current !== animations) {
        outgoingClip?.remove();
        outgoingClone?.remove();
        outgoing.style.removeProperty("opacity");
        outgoing.style.removeProperty("transition");
        return;
      }
      const shiftedLayers = [secondLayer, thirdLayer].filter((element): element is HTMLElement => Boolean(element && element !== outgoing && element !== incoming));
      const participants = [...new Set([incoming, outgoing, ...shiftedLayers])];
      participants.forEach((element) => { element.style.transition = "none"; });
      incoming.style.transform = "translate3d(0, 0, 0) scale(1) rotate(0deg)";
      incoming.style.opacity = "1";
      if (!outgoingClone) {
        outgoing.style.transform = `translate3d(${endX}px, 0, 0) rotate(${direction === 1 ? -13 : 13}deg)`;
        outgoing.style.opacity = "0";
      }
      if (secondLayer && secondLayer !== outgoing && secondLayer !== incoming) {
        secondLayer.style.transform = "translate3d(15px, 14px, 0) scale(.96) rotate(1deg)";
        secondLayer.style.opacity = ".66";
      }
      if (thirdLayer && thirdLayer !== outgoing && thirdLayer !== incoming && thirdLayer !== secondLayer) {
        thirdLayer.style.transform = "translate3d(26px, 27px, 0) scale(.92) rotate(2deg)";
        thirdLayer.style.opacity = ".34";
      }
      animations.forEach((animation) => animation.cancel());
      flushSync(() => {
        setCardIndex(target);
        setSwipeOut(0);
        dragXRef.current = 0;
        setDragX(0);
        setSwipeDuration(280);
      });
      outgoingClip?.remove();
      outgoingClone?.remove();
      incoming.style.removeProperty("transform");
      incoming.style.removeProperty("opacity");
      outgoing.style.removeProperty("transform");
      shiftedLayers.forEach((element) => {
        element.style.removeProperty("transform");
        element.style.removeProperty("opacity");
      });
      void incoming.offsetWidth;
      void outgoing.offsetWidth;
      requestAnimationFrame(() => {
        incoming.style.removeProperty("transition");
        shiftedLayers.forEach((element) => element.style.removeProperty("transition"));
        outgoing.style.transition = "opacity 100ms ease-out";
        void outgoing.offsetWidth;
        outgoing.style.removeProperty("opacity");
        window.setTimeout(() => outgoing.style.removeProperty("transition"), 110);
      });
      runningCardAnimations.current = [];
    });
  }

  function onDragStart(event: PointerEvent<HTMLElement>) {
    if (swipeOut || writingCardId !== null) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragStart.current = { x: event.clientX, y: event.clientY, time: performance.now() };
    dragXRef.current = 0;
    cardDragActive.current = true;
    cardGestureAxis.current = "pending";
    cardTouchMoveBlocker.current = (touchEvent) => {
      if (!cardDragActive.current || cardGestureAxis.current !== "horizontal") return;
      touchEvent.preventDefault();
      if (lockedCardBody.current) lockedCardBody.current.element.scrollTop = lockedCardBody.current.scrollTop;
    };
    document.addEventListener("touchmove", cardTouchMoveBlocker.current, { passive: false });
    setDragging(true);
  }

  function unlockCardScroll() {
    if (cardTouchMoveBlocker.current) {
      document.removeEventListener("touchmove", cardTouchMoveBlocker.current);
      cardTouchMoveBlocker.current = null;
    }
    if (lockedCardBody.current) {
      const { element, scrollTop, overflowY, touchAction } = lockedCardBody.current;
      element.style.overflowY = overflowY;
      element.style.touchAction = touchAction;
      element.scrollTop = scrollTop;
      lockedCardBody.current = null;
    }
  }

  function onDragMove(event: PointerEvent<HTMLElement>) {
    if (!cardDragActive.current) return;
    const dx = event.clientX - dragStart.current.x;
    const dy = event.clientY - dragStart.current.y;
    if (cardGestureAxis.current === "pending") {
      if (Math.hypot(dx, dy) < 8) return;
      cardGestureAxis.current = Math.abs(dx) > Math.abs(dy) ? "horizontal" : "vertical";
      if (cardGestureAxis.current === "vertical") {
        cardDragActive.current = false;
        unlockCardScroll();
        setDragging(false);
        if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
        return;
      }
      setReorderSelectionLocked(true);
      const body = event.currentTarget.querySelector<HTMLElement>(".card-body-scroll");
      if (body) {
        lockedCardBody.current = {
          element: body,
          scrollTop: body.scrollTop,
          overflowY: body.style.overflowY,
          touchAction: body.style.touchAction,
        };
        body.style.overflowY = "hidden";
        body.style.touchAction = "none";
      }
    }
    if (cardGestureAxis.current !== "horizontal") return;
    event.preventDefault();
    const nextX = Math.max(-280, Math.min(280, dx));
    dragXRef.current = nextX;
    setDragX(nextX);
  }

  function onDragEnd(event: PointerEvent<HTMLElement>) {
    if (!cardDragActive.current) return;
    cardDragActive.current = false;
    setReorderSelectionLocked(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    setDragging(false);
    const currentX = dragXRef.current;
    const elapsed = Math.max(1, performance.now() - dragStart.current.time);
    const speed = Math.abs(currentX) / elapsed;
    const desktopSwipe = window.matchMedia("(min-width: 761px)").matches;
    const finishDuration = desktopSwipe
      ? speed >= 0.8 ? 420 : speed <= 0.25 ? 620 : Math.round(620 - ((speed - 0.25) / 0.55) * 200)
      : speed >= 0.8 ? 220 : speed <= 0.25 ? 360 : Math.round(360 - ((speed - 0.25) / 0.55) * 140);
    const flick = elapsed < 240 && Math.abs(currentX) > 38;
    if (currentX < -76 || (flick && currentX < 0)) {
      changeCard(1, true, finishDuration);
      unlockCardScroll();
    } else if (currentX > 76 || (flick && currentX > 0)) {
      changeCard(-1, true, finishDuration);
      unlockCardScroll();
    } else {
      unlockCardScroll();
      dragXRef.current = 0;
      setSwipeDuration(240);
      setDragX(0);
    }
  }

  function onDragCancel(event: PointerEvent<HTMLElement>) {
    if (!cardDragActive.current) return;
    cardDragActive.current = false;
    setReorderSelectionLocked(false);
    unlockCardScroll();
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    setDragging(false);
    dragXRef.current = 0;
    setSwipeDuration(240);
    setDragX(0);
  }

  function fitCardBody(textarea: HTMLTextAreaElement) {
    const scroller = textarea.parentElement;
    if (!scroller) return;
    const scrollTop = scroller.scrollTop;
    textarea.style.height = "0px";
    textarea.style.height = `${Math.max(scroller.clientHeight, textarea.scrollHeight)}px`;
    scroller.scrollTop = scrollTop;
  }

  function syncGridCardScrollbar(scroller: HTMLParagraphElement) {
    requestAnimationFrame(() => {
      const card = scroller.closest<HTMLElement>(".notecard-grid-card");
      if (!card) return;
      const scrollable = scroller.scrollHeight > scroller.clientHeight + 1;
      card.classList.toggle("has-grid-scroll", scrollable);
      if (!scrollable) return;
      const cardRect = card.getBoundingClientRect();
      const scrollerRect = scroller.getBoundingClientRect();
      const trackHeight = scroller.clientHeight;
      const thumbHeight = Math.max(28, trackHeight * (scroller.clientHeight / scroller.scrollHeight));
      const scrollRange = Math.max(1, scroller.scrollHeight - scroller.clientHeight);
      const thumbTop = (scroller.scrollTop / scrollRange) * (trackHeight - thumbHeight);
      card.style.setProperty("--grid-scroll-top", `${scrollerRect.top - cardRect.top}px`);
      card.style.setProperty("--grid-scroll-height", `${trackHeight}px`);
      card.style.setProperty("--grid-scroll-thumb-height", `${thumbHeight}px`);
      card.style.setProperty("--grid-scroll-thumb-top", `${thumbTop}px`);
    });
  }

  function syncSwipeCardScrollbar(scroller: HTMLElement) {
    requestAnimationFrame(() => {
      const card = scroller.closest<HTMLElement>(".note-card");
      if (!card) return;
      const scrollable = scroller.scrollHeight > scroller.clientHeight + 1;
      card.classList.toggle("has-swipe-scroll", scrollable);
      if (!scrollable) return;
      const cardRect = card.getBoundingClientRect();
      const scrollerRect = scroller.getBoundingClientRect();
      const trackHeight = scroller.clientHeight;
      const thumbHeight = Math.max(28, trackHeight * (scroller.clientHeight / scroller.scrollHeight));
      const scrollRange = Math.max(1, scroller.scrollHeight - scroller.clientHeight);
      const thumbTop = (scroller.scrollTop / scrollRange) * (trackHeight - thumbHeight);
      card.style.setProperty("--swipe-scroll-top", `${scrollerRect.top - cardRect.top}px`);
      card.style.setProperty("--swipe-scroll-height", `${trackHeight}px`);
      card.style.setProperty("--swipe-scroll-thumb-height", `${thumbHeight}px`);
      card.style.setProperty("--swipe-scroll-thumb-top", `${thumbTop}px`);
    });
  }

  function beginCardWriting(cardId: number) {
    if (writingTransitionTimer.current) {
      clearTimeout(writingTransitionTimer.current);
      writingTransitionTimer.current = null;
    }
    if (writingCardId === cardId && writingExpanded) return;
    const workspace = document.querySelector<HTMLElement>(".workspace-shell");
    if (workspace) {
      workspace.scrollTop = 0;
      workspace.classList.add("is-writing-active");
    }
    window.scrollTo(0, 0);
    setWritingCardId(cardId);
    setWritingExpanded(false);
    requestAnimationFrame(() => {
      requestAnimationFrame(() => setWritingExpanded(true));
    });
  }

  function closeCardWriting(cardId: number) {
    setWritingExpanded(false);
    if (writingTransitionTimer.current) clearTimeout(writingTransitionTimer.current);
    writingTransitionTimer.current = setTimeout(() => {
      setWritingCardId((current) => current === cardId ? null : current);
      writingTransitionTimer.current = null;
    }, 430);
  }

  function placeCaretAtEnd(field: HTMLInputElement | HTMLTextAreaElement) {
    if (!window.matchMedia("(max-width: 760px)").matches) return;
    requestAnimationFrame(() => {
      const end = field.value.length;
      field.setSelectionRange(end, end);
      if (field instanceof HTMLTextAreaElement) {
        field.parentElement?.scrollTo({ top: field.parentElement.scrollHeight, behavior: "auto" });
      }
    });
  }

  function addCardTitle(cardId: number) {
    setTitleEditors((current) => current.includes(cardId) ? current : [...current, cardId]);
    requestAnimationFrame(() => {
      const title = cardElements.current.get(cardId)?.querySelector<HTMLInputElement>(".card-title");
      title?.focus({ preventScroll: true });
      if (title) placeCaretAtEnd(title);
      keepWritingAfterBlur.current = false;
    });
  }

  function addGridCardTitle(cardId: number) {
    setTitleEditors((current) => current.includes(cardId) ? current : [...current, cardId]);
    requestAnimationFrame(() => gridEditorElement.current?.querySelector<HTMLInputElement>(".card-title")?.focus({ preventScroll: true }));
  }

  function openGridCard(cardId: number, index: number, element: HTMLElement) {
    gridEditorOrigin.current = element.getBoundingClientRect();
    setCardIndex(index);
    setGridEditorClosing(false);
    setGridEditorCardId(cardId);
  }

  function closeGridCardEditor() {
    if (gridEditorCardId === null || gridEditorClosing) return;
    const editor = gridEditorElement.current;
    const layer = gridEditorLayer.current;
    const source = gridCardElements.current.get(gridEditorCardId);
    if (!editor || !source) {
      setGridEditorCardId(null);
      return;
    }
    setGridEditorClosing(true);
    gridEditorAnimations.current.forEach((animation) => animation.cancel());
    const destination = editor.getBoundingClientRect();
    const target = source.getBoundingClientRect();
    const dx = target.left - destination.left;
    const dy = target.top - destination.top;
    const scaleX = target.width / destination.width;
    const scaleY = target.height / destination.height;
    const mobile = window.matchMedia("(max-width: 760px)").matches;
    const clipRight = Math.max(0, destination.width - target.width);
    const clipBottom = Math.max(0, destination.height - target.height);
    if (mobile) source.style.opacity = "1";
    if (mobile && layer) layer.style.backgroundColor = "transparent";
    const editorAnimation = mobile
      ? editor.animate([
        { transform: "translate3d(0, 0, 0)", clipPath: "inset(0 0 0 0 round 11px)", opacity: 1, offset: 0 },
        { transform: `translate3d(${dx}px, ${dy}px, 0)`, clipPath: `inset(0 ${clipRight}px ${clipBottom}px 0 round 15px)`, opacity: 1, offset: .86 },
        { transform: `translate3d(${dx}px, ${dy}px, 0)`, clipPath: `inset(0 ${clipRight}px ${clipBottom}px 0 round 15px)`, opacity: 0, offset: 1 },
      ], { duration: 250, easing: "cubic-bezier(.4,0,.3,1)", fill: "both" })
      : editor.animate([
        { transform: "translate3d(0, 0, 0) scale(1)", borderRadius: "11px" },
        { transform: `translate3d(${dx}px, ${dy}px, 0) scale(${scaleX}, ${scaleY})`, borderRadius: "15px" },
      ], { duration: 260, easing: "cubic-bezier(.4,0,.3,1)", fill: "both" });
    const animations = [editorAnimation];
    if (mobile) {
      const editorBody = editor.querySelector<HTMLElement>(".card-body");
      const sourceBody = source.querySelector<HTMLElement>("p");
      if (editorBody && sourceBody) {
        const editorBodyRect = editorBody.getBoundingClientRect();
        const sourceBodyRect = sourceBody.getBoundingClientRect();
        const editorPaddingLeft = Number.parseFloat(getComputedStyle(editorBody).paddingLeft) || 0;
        const sourcePaddingLeft = Number.parseFloat(getComputedStyle(sourceBody).paddingLeft) || 0;
        const correctionX = sourceBodyRect.left + sourcePaddingLeft - (editorBodyRect.left + editorPaddingLeft + dx);
        animations.push(editorBody.animate([
          { transform: "translate3d(0, 0, 0)" },
          { transform: `translate3d(${correctionX}px, 0, 0)` },
        ], { duration: 250, easing: "cubic-bezier(.4,0,.3,1)", fill: "both" }));
      }
      const editorTitle = editor.querySelector<HTMLElement>(".card-title");
      const sourceTitle = source.querySelector<HTMLElement>("strong");
      if (editorTitle && sourceTitle) {
        const editorTitleRect = editorTitle.getBoundingClientRect();
        const sourceTitleRect = sourceTitle.getBoundingClientRect();
        const correctionX = sourceTitleRect.left - (editorTitleRect.left + dx);
        animations.push(editorTitle.animate([
          { transform: "translate3d(0, 0, 0)" },
          { transform: `translate3d(${correctionX}px, 0, 0)` },
        ], { duration: 250, easing: "cubic-bezier(.4,0,.3,1)", fill: "both" }));
      }
    }
    if (!mobile && layer) animations.push(layer.animate([{ backgroundColor: "rgba(2,3,5,.68)" }, { backgroundColor: "rgba(2,3,5,0)" }], { duration: 210, easing: "ease-in", fill: "both" }));
    gridEditorAnimations.current = animations;
    void Promise.allSettled(animations.map((animation) => animation.finished)).then(() => {
      if (gridEditorAnimations.current !== animations) return;
      gridEditorAnimations.current = [];
      flushSync(() => {
        setGridEditorCardId(null);
        setGridEditorClosing(false);
      });
      source.style.removeProperty("opacity");
    });
  }

  function startCardFieldGesture(event: PointerEvent<HTMLInputElement | HTMLTextAreaElement>, cardId: number) {
    if (writingActive) return;
    event.stopPropagation();
    if (topicCards.length < 2) {
      beginCardWriting(cardId);
      event.currentTarget.focus({ preventScroll: true });
      placeCaretAtEnd(event.currentTarget);
      return;
    }
    if (event.pointerType === "mouse") {
      beginCardWriting(cardId);
      return;
    }
    event.preventDefault();
    onDragStart(event);
  }

  function moveCardFieldGesture(event: PointerEvent<HTMLInputElement | HTMLTextAreaElement>) {
    if (writingActive) return;
    event.stopPropagation();
    onDragMove(event);
  }

  function finishCardFieldGesture(event: PointerEvent<HTMLInputElement | HTMLTextAreaElement>, cardId: number) {
    if (writingActive) return;
    event.stopPropagation();
    const isTap = cardDragActive.current
      && cardGestureAxis.current === "pending"
      && Math.abs(dragXRef.current) < 8;
    if (!isTap) {
      if (cardDragActive.current) onDragEnd(event);
      return;
    }
    cardDragActive.current = false;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    setDragging(false);
    dragXRef.current = 0;
    setDragX(0);
    const field = event.currentTarget;
    beginCardWriting(cardId);
    field.focus({ preventScroll: true });
    placeCaretAtEnd(field);
  }

  function cancelCardFieldGesture(event: PointerEvent<HTMLInputElement | HTMLTextAreaElement>) {
    if (writingActive) return;
    event.stopPropagation();
    onDragCancel(event);
  }

  function dismissKeyboardFromWritingMargin(event: PointerEvent<HTMLElement>) {
    event.preventDefault();
    event.stopPropagation();
    const activeElement = document.activeElement;
    if (!(activeElement instanceof HTMLElement) || !activeElement.matches(".card-title, .card-body")) return;
    keepWritingAfterBlur.current = true;
    activeElement.blur();
  }

  function startWritingExitGesture(event: PointerEvent<HTMLElement>) {
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    writingExitGesture.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      shouldExit: false,
    };
  }

  function handleWritingMarginPointerMove(event: PointerEvent<HTMLElement>) {
    const gesture = writingExitGesture.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    event.preventDefault();
    const dx = event.clientX - gesture.startX;
    const dy = event.clientY - gesture.startY;
    gesture.shouldExit = dy >= 72 && dy > Math.abs(dx) * 1.15;
  }

  function finishWritingMarginGesture(event: PointerEvent<HTMLElement>, cardId: number) {
    const gesture = writingExitGesture.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    writingExitGesture.current = null;
    if (!gesture.shouldExit) return;
    keepWritingAfterBlur.current = false;
    const activeElement = document.activeElement;
    if (activeElement instanceof HTMLElement && activeElement.matches(".card-title, .card-body")) {
      activeElement.blur();
    }
    closeCardWriting(cardId);
  }

  function cancelWritingMarginGesture(event: PointerEvent<HTMLElement>) {
    if (writingExitGesture.current?.pointerId === event.pointerId) writingExitGesture.current = null;
  }

  function finishCardWriting(cardId: number) {
    requestAnimationFrame(() => {
      if (keepWritingAfterBlur.current) {
        keepWritingAfterBlur.current = false;
        return;
      }
      const card = cardElements.current.get(cardId);
      const activeElement = document.activeElement;
      const stillWriting = activeElement instanceof HTMLElement
        && card?.contains(activeElement)
        && activeElement.matches(".card-title, .card-body");
      if (!stillWriting) {
        closeCardWriting(cardId);
      }
    });
  }

  if (loading) return <main className="loading-screen"><NotebookLogo /><p>Opening Notebook…</p></main>;

  const selectedFolder = selectedFolderId === null ? null : data.folders.find((folder) => folder.id === selectedFolderId) ?? null;
  const selectedFolderName = selectedFolder?.name ?? data.homeName;
  const renderFolderSwitcher = (placement: "desktop" | "mobile") => (
    <div className={`folder-switcher ${placement}-folder-switcher`}>
      <button className="folder-trigger" aria-label="Choose folder" aria-haspopup="menu" aria-expanded={folderMenuOpen} onClick={() => setFolderMenuOpen((open) => !open)}><Folder size={18} /><strong>{selectedFolderName}</strong><ChevronDown size={17} className={folderMenuOpen ? "is-open" : ""} /></button>
      {folderMenuOpen && <div className="folder-dropdown" role="menu"
        onPointerDownCapture={() => { suppressFolderClickUntil.current = 0; }}
        onClickCapture={(event) => {
          if (event.detail === 0 || Date.now() >= suppressFolderClickUntil.current) return;
          event.preventDefault();
          event.stopPropagation();
        }}>
        <div className="folder-order-list" role="presentation">
          {folderRows.map((folder, index) => {
            const selectionId = folder.id || null;
            const isSource = folderDrop?.sourceId === folder.id;
            const isTarget = !isSource && folderDrop?.targetId === folder.id;
            return (
              <div key={folder.id} data-folder-order-id={folder.id}
                className={`folder-dropdown-row ${selectedFolderId === selectionId ? "active" : ""} ${isSource ? "is-dragging" : ""} ${isTarget ? "drag-over" : ""}`}
                onPointerDown={(event) => startFolderDrag(event, folder.id)}
                onPointerMove={moveFolderDrag}
                onPointerUp={finishFolderDrag}
                onPointerCancel={finishFolderDrag}
                onLostPointerCapture={(event) => { if (event.target === event.currentTarget) finishFolderDrag(event); }}
                onPointerLeave={(event) => { if (!folderDrag.current?.active && event.pointerType === "mouse") finishFolderDrag(event); }}>
                <button className="folder-dropdown-choice" role="menuitem"
                  aria-keyshortcuts={folderRows.length > 1 ? "Alt+ArrowUp Alt+ArrowDown" : undefined}
                  onKeyDown={(event) => {
                    if (!event.altKey || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
                    event.preventDefault();
                    const neighbor = folderRows[index + (event.key === "ArrowUp" ? -1 : 1)];
                    if (neighbor) void reorderFolders(folder.id, neighbor.id);
                  }}
                  onClick={() => { setSelectedFolderId(selectionId); setFolderMenuOpen(false); }}>
                  <span>{folder.name}</span>{selectedFolderId === selectionId && <Check size={16} />}
                </button>
                <button className="folder-dropdown-actions" aria-label={`Rename ${folder.name}`} title="Rename folder"
                  onClick={() => { setFolderMenuOpen(false); setFolderDraft({ id: folder.id, name: folder.name }); }}>
                  <MoreHorizontal size={17} />
                </button>
              </div>
            );
          })}
        </div>
        <button className="folder-dropdown-new" role="menuitem" onClick={() => { setFolderMenuOpen(false); setFolderDraft({ id: null, name: "" }); }}><FolderPlus size={17} /> New folder</button>
      </div>}
    </div>
  );

  if (!activeTopic) {
    return (
      <main className="home-shell" onScroll={handleHomeScroll}>
        <header className="home-header">
          <div className="brand-lockup"><NotebookLogo /><span>Notebook</span></div>
          {renderFolderSwitcher("desktop")}
          <button className="icon-button home-settings" aria-label="Open settings" onClick={() => setSettingsOpen(true)}><SharpGearIcon /></button>
        </header>
        <section className="home-content">
          {error && <div className="error-banner">{error}<button onClick={() => setError("")}><X size={16} /></button></div>}
          {renderFolderSwitcher("mobile")}
          <div className="topic-grid">
            {folderTopics.map((topic) => {
              return (
                <button className={`topic-card ${draggedTopicId === topic.id ? "dragging" : ""} ${topicDropTarget === topic.id && draggedTopicId !== topic.id ? "drag-over" : ""}`} data-topic-id={topic.id} draggable key={topic.id} aria-grabbed={draggedTopicId === topic.id} onDragStart={(event) => beginTopicDrag(event, topic.id)} onDragOver={(event) => { event.preventDefault(); event.dataTransfer.dropEffect = "move"; }} onDragEnter={(event) => enterTopicDropZone(event, topic.id)} onDrop={(event) => dropTopic(event, topic.id)} onDragEnd={finishTopicDrag} onPointerDown={(event) => beginTopicPointerDrag(event, topic.id)} onPointerMove={moveTopicPointerDrag} onPointerUp={endTopicPointerDrag} onPointerCancel={cancelTopicPointerDrag} onClick={() => openTopic(topic.id)}>
                  <span className="topic-accent" style={{ background: topic.color }} />
                  <span className="topic-card-copy"><strong>{topic.name}</strong></span>
                  <span role="button" tabIndex={0} className="icon-button" aria-label={`Edit ${topic.name}`} onClick={(event) => { event.stopPropagation(); setEditingTopic(topic); }} onKeyDown={(event) => { if (event.key === "Enter") { event.stopPropagation(); setEditingTopic(topic); } }}><MoreHorizontal size={20} /></span>
                </button>
              );
            })}
            <button className="topic-card new-topic-card" onPointerDown={beginAddPointer} onPointerMove={moveAddPointer} onPointerUp={endAddPointer} onPointerCancel={cancelAddPointer} onClick={(event) => runAddClick(event, createTopic)} aria-label="Create topic"><Plus size={25} /></button>
          </div>
        </section>
        {folderDrop && createPortal(
          <div className="folder-drag-preview folder-dropdown-choice" aria-hidden="true"
            style={{ left: folderDrop.left, top: folderDrop.top, width: folderDrop.width }}>
            <span>{folderRows.find(({ id }) => id === folderDrop.sourceId)?.name}</span>
          </div>, document.body,
        )}
        <span className="home-scroll-indicator" aria-hidden="true" />
        {editingTopic && <TopicDialog topic={editingTopic} onChange={setEditingTopic} onSave={saveTopic} onDelete={deleteTopic} onClose={() => setEditingTopic(null)} />}
        {creatingTopic && <CreateTopicDialog draft={creatingTopic} pending={creatingTopicPending} onChange={setCreatingTopic} onCreate={confirmCreateTopic} onClose={() => { if (!creatingTopicPending) setCreatingTopic(null); }} />}
        {folderDraft && <FolderDialog draft={folderDraft} pending={folderPending} onChange={setFolderDraft} onSave={saveFolder} onDelete={folderDraft.id !== null && folderDraft.id > 0 ? () => { const folder = data.folders.find((item) => item.id === folderDraft.id); if (folder) deleteFolder(folder); } : undefined} onClose={() => { if (!folderPending) setFolderDraft(null); }} />}
        {settingsOpen && <SettingsDialog onClose={() => setSettingsOpen(false)} />}
        {deleteTarget && <DeleteConfirmationDialog target={deleteTarget} pending={deletePending} onConfirm={confirmDelete} onClose={() => { if (!deletePending) setDeleteTarget(null); }} />}
      </main>
    );
  }

  const stackDirection = swipeOut === -1 || (!swipeOut && dragging && dragX > 0) ? -1 : 1;
  const visibleCards = Array.from(
    { length: Math.min(4, topicCards.length) },
    (_, depth) => topicCards[(cardIndex + depth * stackDirection + topicCards.length) % topicCards.length],
  );
  const dragProgress = Math.min(Math.abs(dragX) / 180, 1);
  const writingActive = writingCardId === topicCards[cardIndex]?.id;
  const writingMode = writingExpanded && writingActive;
  const canSwipeCards = topicCards.length > 1;
  const showNotecards = activeTopic.contentMode !== "stickies";
  const showStickies = activeTopic.contentMode !== "cards";
  const gridEditorCard = gridEditorCardId === null ? null : topicCards.find((card) => card.id === gridEditorCardId) ?? null;
  const sidebarMenuTopic = sidebarMenu ? data.topics.find((topic) => topic.id === sidebarMenu.topicId) ?? null : null;
  return (
    <>
    <main ref={topicHomeUnderlayRef} className="home-shell topic-home-underlay" aria-hidden="true">
      <header className="home-header">
        <div className="brand-lockup"><NotebookLogo /><span>Notebook</span></div>
        <span className="icon-button home-settings"><SharpGearIcon /></span>
      </header>
      <section className="home-content">
        <div className="folder-switcher mobile-folder-switcher"><div className="folder-trigger"><Folder size={18} /><strong>{selectedFolderName}</strong><ChevronDown size={17} /></div></div>
        <div className="topic-grid">
          {folderTopics.map((topic) => <div className="topic-card" key={topic.id}><span className="topic-accent" style={{ background: topic.color }} /><span className="topic-card-copy"><strong>{topic.name}</strong></span><span className="icon-button"><MoreHorizontal size={20} /></span></div>)}
          <div className="topic-card new-topic-card"><Plus size={25} /></div>
        </div>
      </section>
    </main>
    <main ref={workspaceShellRef} className={`workspace-shell ${sidebarCollapsed ? "sidebar-collapsed" : ""} ${writingActive ? "is-writing-active" : ""} ${writingMode ? "is-writing" : ""}`} style={{ "--topic-color": activeTopic.color } as CSSProperties} onClickCapture={(event) => { if (Date.now() < suppressTopicPageClickUntil.current) { event.preventDefault(); event.stopPropagation(); } }} onPointerDown={startTopicBackSwipe} onPointerMove={moveTopicBackSwipe} onPointerUp={finishTopicBackSwipe} onPointerCancel={cancelTopicBackSwipe}>
      <button className="sidebar-toggle" aria-label={sidebarCollapsed ? "Show sidebar" : "Hide sidebar"} title={sidebarCollapsed ? "Show sidebar" : "Hide sidebar"} onClick={() => setSidebarCollapsed((collapsed) => !collapsed)}>{sidebarCollapsed ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}</button>
      <aside className="workspace-sidebar">
        <button className="brand-lockup sidebar-brand" onClick={() => setActiveTopicId(null)}><NotebookLogo /><span>Notebook</span></button>
        <nav className="topic-nav">{folderTopics.map((topic) => <div key={topic.id} className={`sidebar-topic-row ${sidebarMenu?.topicId === topic.id ? "menu-open" : ""} ${renamingSidebarTopicId === topic.id ? "renaming" : ""}`}>
          <button data-topic-id={topic.id} draggable={renamingSidebarTopicId !== topic.id} className={`sidebar-topic-main ${topic.id === activeTopic.id ? "active" : ""} ${draggedTopicId === topic.id ? "dragging" : ""} ${topicDropTarget === topic.id && draggedTopicId !== topic.id ? "drag-over" : ""}`} aria-grabbed={draggedTopicId === topic.id} onDragStart={(event) => beginTopicDrag(event, topic.id)} onDragOver={(event) => { event.preventDefault(); event.dataTransfer.dropEffect = "move"; }} onDragEnter={(event) => enterTopicDropZone(event, topic.id)} onDrop={(event) => dropTopic(event, topic.id)} onDragEnd={finishTopicDrag} onPointerDown={(event) => beginTopicPointerDrag(event, topic.id)} onPointerMove={moveTopicPointerDrag} onPointerUp={endTopicPointerDrag} onPointerCancel={cancelTopicPointerDrag} onClick={() => openTopic(topic.id)} disabled={renamingSidebarTopicId === topic.id}><span style={{ background: topic.color }} />{renamingSidebarTopicId !== topic.id && <em>{topic.name}</em>}</button>
          {renamingSidebarTopicId === topic.id && <input className="sidebar-rename-input" autoFocus aria-label={`Rename ${topic.name}`} value={sidebarRenameDraft} maxLength={60} onPointerDown={(event) => event.stopPropagation()} onClick={(event) => event.stopPropagation()} onChange={(event) => setSidebarRenameDraft(event.target.value)} onBlur={() => finishSidebarRename(topic)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); event.currentTarget.blur(); } else if (event.key === "Escape") { event.preventDefault(); cancelSidebarRename.current = true; event.currentTarget.blur(); } }} />}
          <button className="sidebar-topic-actions" aria-label={`Actions for ${topic.name}`} aria-expanded={sidebarMenu?.topicId === topic.id} onPointerDown={(event) => event.stopPropagation()} onClick={(event) => { event.stopPropagation(); toggleSidebarTopicMenu(event, topic.id); }}><MoreHorizontal size={17} /></button>
        </div>)}</nav>
        <button className="sidebar-new" onPointerDown={beginAddPointer} onPointerMove={moveAddPointer} onPointerUp={endAddPointer} onPointerCancel={cancelAddPointer} onClick={(event) => runAddClick(event, createTopic)} aria-label="Create topic"><Plus size={18} /></button>
      </aside>
      {sidebarMenu && sidebarMenuTopic && createPortal(<div className="sidebar-topic-menu" role="menu" style={{ top: sidebarMenu.top, left: sidebarMenu.left, transform: sidebarMenu.opensUp ? "translateY(-100%)" : undefined }}><button role="menuitem" onClick={() => startSidebarRename(sidebarMenuTopic)}><Type size={15} /> Rename</button><button role="menuitem" onClick={() => openTopicColor(sidebarMenuTopic)}><Palette size={15} /> Color</button><button className="danger" role="menuitem" onClick={() => { setSidebarMenu(null); void deleteTopic(sidebarMenuTopic); }}><Trash2 size={15} /> Delete</button></div>, document.body)}
      <section className="workspace-main">
        <header className="workspace-header">
          <div><div className="topic-title-row"><span className="sidebar-toggle-space" aria-hidden="true" /><button className="topic-symbol" aria-label="Change topic color" title="Change topic color" onClick={() => openTopicColor(activeTopic)} /><div className="topic-title-editor"><button className={`topic-title-button ${topicTitleDraft !== null ? "is-editing" : ""}`} aria-label="Edit topic name" title="Edit topic name" onClick={() => { cancelTopicTitleEdit.current = false; setTopicTitleDraft(activeTopic.name); }}><h1>{activeTopic.name}</h1></button>{topicTitleDraft !== null && <input className="topic-title-input" autoFocus aria-label="Topic name" value={topicTitleDraft} maxLength={60} onFocus={(event) => event.currentTarget.select()} onChange={(event) => setTopicTitleDraft(event.target.value)} onBlur={commitTopicTitle} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); event.currentTarget.blur(); } else if (event.key === "Escape") { event.preventDefault(); cancelTopicTitleEdit.current = true; event.currentTarget.blur(); } }} />}</div></div></div>
          <div className="header-actions"><button className="icon-button" aria-label="Topic settings" onClick={() => setTopicSettingsOpen(true)}><Settings2 size={19} /></button></div>
        </header>
        {error && <div className="error-banner workspace-error">{error}<button onClick={() => setError("")}><X size={16} /></button></div>}
        <div className={`workspace-grid ${writingMode ? "is-writing" : ""}`}>
          {showNotecards && <section className="notecard-section">
            {topicCards.length > 0 && cardView === "deck" && <button className="section-add notecard-add notecard-add-mobile" onPointerDown={beginAddPointer} onPointerMove={moveAddPointer} onPointerUp={endAddPointer} onPointerCancel={cancelAddPointer} onClick={(event) => runAddClick(event, () => void createCard())} aria-label="Create notecard"><Plus size={18} /></button>}
            {topicCards.length ? (
              cardView === "grid" ? <div className="notecard-grid">
                {topicCards.map((card, index) => <article ref={(element) => { if (element) gridCardElements.current.set(card.id, element); else gridCardElements.current.delete(card.id); }} data-card-id={card.id} key={card.id} role="button" tabIndex={0} className={`notecard-grid-card ${card.title ? "has-title" : "no-title"} ${index === topicCards.length - 1 ? "is-last" : ""} ${draggedGridCardId === card.id ? "dragging" : ""} ${gridCardDropTarget === card.id ? "drag-over" : ""} ${gridEditorCardId === card.id ? "is-open" : ""} ${createdCardId === card.id ? "just-created" : ""}`} onClick={(event) => { if (Date.now() >= suppressGridCardOpenUntil.current) openGridCard(card.id, index, event.currentTarget); }} onKeyDown={(event) => { if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); openGridCard(card.id, index, event.currentTarget); } }} onAnimationEnd={(event) => { if (event.target === event.currentTarget && createdCardId === card.id) setCreatedCardId(null); }} aria-label={`Open notecard ${card.title || index + 1}`}><button className="notecard-grid-drag-zone" aria-label="Rearrange notecard" onClick={(event) => event.stopPropagation()} onPointerDown={(event) => beginGridCardPointerDrag(event, card.id)} onPointerMove={moveGridCardPointerDrag} onPointerUp={endGridCardPointerDrag} onPointerCancel={cancelGridCardPointerDrag} />{card.title && <strong>{card.title}</strong>}<p ref={(element) => { if (element) syncGridCardScrollbar(element); }} onScroll={(event) => syncGridCardScrollbar(event.currentTarget)}>{card.content}</p><span className="grid-card-scrollbar" aria-hidden="true"><span /></span>{index === topicCards.length - 1 && <button className="notecard-grid-inline-add" onPointerDown={beginAddPointer} onPointerMove={moveAddPointer} onPointerUp={endAddPointer} onPointerCancel={cancelAddPointer} onClick={(event) => { event.stopPropagation(); runAddClick(event, () => void createCard()); }} aria-label="Create notecard"><Plus size={18} /></button>}</article>)}
              </div> : <div className={`deck-wrap ${writingMode ? "is-writing" : ""}`}>
                <div className={`card-deck ${swipeOut ? "is-swiping" : ""} ${dragging ? "is-dragging" : ""} ${writingMode ? "is-writing" : ""}`} style={{ "--swipe-duration": `${swipeDuration}ms` } as CSSProperties}>
                  {visibleCards.map((card, depth) => (
                    <article ref={(element) => { if (element) cardElements.current.set(card.id, element); else cardElements.current.delete(card.id); }} key={card.id} className={`note-card depth-${depth} ${depth === 0 && createdCardId === card.id ? "just-created" : ""}`} style={depth === 0 && !swipeOut ? { transform: `translate3d(${dragX}px, 0, 0) rotate(${dragX / 22}deg)` } : depth === 1 && dragging ? { transform: `translate3d(${15 * (1 - dragProgress)}px, ${14 * (1 - dragProgress)}px, 0) scale(${0.96 + 0.04 * dragProgress}) rotate(${1 - dragProgress}deg)`, opacity: 0.66 + 0.34 * dragProgress } : undefined} onAnimationEnd={(event) => { if (event.target === event.currentTarget && createdCardId === card.id) setCreatedCardId(null); }} onPointerDown={canSwipeCards && depth === 0 && !writingActive ? (event) => { if (event.pointerType !== "mouse" && !(event.target as HTMLElement).closest("button")) onDragStart(event); } : undefined} onPointerMove={canSwipeCards && depth === 0 && !writingActive ? onDragMove : undefined} onPointerUp={canSwipeCards && depth === 0 && !writingActive ? onDragEnd : undefined} onPointerCancel={canSwipeCards && depth === 0 && !writingActive ? onDragCancel : undefined}>
                      {depth === 0 && writingMode && <><span className="writing-margin-zone writing-margin-left" aria-hidden="true" onPointerDown={dismissKeyboardFromWritingMargin} /><span className="writing-margin-zone writing-margin-right" aria-hidden="true" onPointerDown={dismissKeyboardFromWritingMargin} /><span className="writing-top-gesture" aria-hidden="true" onPointerDown={startWritingExitGesture} onPointerMove={handleWritingMarginPointerMove} onPointerUp={(event) => finishWritingMarginGesture(event, card.id)} onPointerCancel={cancelWritingMarginGesture} /></>}
                      {depth === 0 ? <>
                        <div className={`card-toolbar ${!canSwipeCards ? "no-drag" : ""}`}>{canSwipeCards && <button className="drag-handle" aria-label="Drag to change notecard" onPointerDown={onDragStart} onPointerMove={onDragMove} onPointerUp={onDragEnd} onPointerCancel={onDragCancel}><GripHorizontal size={21} /></button>}<div className="card-tools">{!card.title && !titleEditors.includes(card.id) && <button aria-label="Add title" onPointerDown={() => { if (writingActive) keepWritingAfterBlur.current = true; }} onClick={() => addCardTitle(card.id)}><Type size={17} /></button>}<button className="card-delete" aria-label="Delete notecard" onClick={() => deleteCard(card.id)}><Trash2 size={17} /></button></div></div>
                        {(card.title || titleEditors.includes(card.id)) && <input className="card-title" aria-label="Notecard title" value={card.title} onPointerDown={(event) => startCardFieldGesture(event, card.id)} onPointerMove={moveCardFieldGesture} onPointerUp={(event) => finishCardFieldGesture(event, card.id)} onPointerCancel={cancelCardFieldGesture} onFocus={(event) => placeCaretAtEnd(event.currentTarget)} onClick={(event) => { if (!writingActive) placeCaretAtEnd(event.currentTarget); }} onChange={(event) => updateCard(card.id, { title: event.target.value })} onBlur={() => { if (!card.title.trim()) setTitleEditors((current) => current.filter((id) => id !== card.id)); finishCardWriting(card.id); }} />}
                        <div ref={(element) => { if (element) syncSwipeCardScrollbar(element); }} className="card-body-scroll" onScroll={(event) => syncSwipeCardScrollbar(event.currentTarget)}><textarea ref={(element) => { if (element) fitCardBody(element); }} className="card-body" aria-label="Notecard text" value={card.content} onPointerDown={(event) => startCardFieldGesture(event, card.id)} onPointerMove={moveCardFieldGesture} onPointerUp={(event) => finishCardFieldGesture(event, card.id)} onPointerCancel={cancelCardFieldGesture} onFocus={(event) => placeCaretAtEnd(event.currentTarget)} onClick={(event) => { if (!writingActive) placeCaretAtEnd(event.currentTarget); }} onBlur={() => finishCardWriting(card.id)} onInput={(event) => { fitCardBody(event.currentTarget); if (event.currentTarget.parentElement) syncSwipeCardScrollbar(event.currentTarget.parentElement); }} onChange={(event) => updateCard(card.id, { content: event.target.value })} /></div><span className="swipe-card-scrollbar" aria-hidden="true"><span /></span>
                      </> : <><div className="card-toolbar preview-toolbar" aria-hidden="true" />{card.title && <input className="card-title" aria-label="" aria-hidden="true" tabIndex={-1} readOnly value={card.title} />}<div className="card-body-scroll"><textarea ref={(element) => { if (element) fitCardBody(element); }} className="card-body" aria-label="" aria-hidden="true" tabIndex={-1} readOnly value={card.content} /></div></>}
                    </article>
                  ))}
                </div>
                <button className="section-add notecard-add notecard-add-desktop" onPointerDown={beginAddPointer} onPointerMove={moveAddPointer} onPointerUp={endAddPointer} onPointerCancel={cancelAddPointer} onClick={(event) => runAddClick(event, () => void createCard())} aria-label="Create notecard"><Plus size={18} /></button>
              </div>
            ) : <button className="section-empty notecard-empty" onPointerDown={beginAddPointer} onPointerMove={moveAddPointer} onPointerUp={endAddPointer} onPointerCancel={cancelAddPointer} onClick={(event) => runAddClick(event, () => void createCard())} aria-label="Create notecard"><Plus size={27} /></button>}
          </section>}
          {showStickies && <section className="sticky-section">
            <div className="sticky-grid">
              {topicStickies.map((note) => <article ref={(element) => { if (element) stickyElements.current.set(note.id, element); else stickyElements.current.delete(note.id); }} data-sticky-id={note.id} className={`sticky-card ${draggedStickyId === note.id ? "dragging" : ""} ${stickyDropTarget === note.id ? "drag-over" : ""}`} key={note.id}><button className="sticky-drag-zone" aria-label="Rearrange sticky note" onPointerDown={(event) => beginStickyPointerDrag(event, note.id)} onPointerMove={moveStickyPointerDrag} onPointerUp={endStickyPointerDrag} onPointerCancel={cancelStickyPointerDrag} /><textarea aria-label="Sticky note" value={note.content} onChange={(event) => updateSticky(note.id, event.target.value)} /><button className="sticky-delete" aria-label="Delete sticky note" onPointerDown={(event) => event.preventDefault()} onClick={() => deleteSticky(note.id)}><Trash2 size={15} /></button></article>)}
              <button className="add-sticky" onPointerDown={beginAddPointer} onPointerMove={moveAddPointer} onPointerUp={endAddPointer} onPointerCancel={cancelAddPointer} onClick={(event) => runAddClick(event, () => void createSticky())} aria-label="Create sticky note"><Plus size={23} /></button>
            </div>
          </section>}
        </div>
      </section>
      {gridEditorCard && <div ref={gridEditorLayer} className="grid-writing-layer" role="presentation" onPointerDown={(event) => { if (event.currentTarget === event.target) closeGridCardEditor(); }}>
        <article ref={gridEditorElement} className={`grid-writing-card ${gridEditorClosing ? "is-closing" : ""}`} aria-label={`Editing ${gridEditorCard.title || "notecard"}`}>
          <div className="card-toolbar"><div /><div className="card-tools">{!gridEditorCard.title && !titleEditors.includes(gridEditorCard.id) && <button aria-label="Add title" onClick={() => addGridCardTitle(gridEditorCard.id)}><Type size={17} /></button>}<button className="card-delete" aria-label="Delete notecard" onClick={() => void deleteCard(gridEditorCard.id)}><Trash2 size={17} /></button></div></div>
          {(gridEditorCard.title || titleEditors.includes(gridEditorCard.id)) && <input className="card-title" aria-label="Notecard title" value={gridEditorCard.title} onChange={(event) => updateCard(gridEditorCard.id, { title: event.target.value })} onBlur={() => { if (!gridEditorCard.title.trim()) setTitleEditors((current) => current.filter((id) => id !== gridEditorCard.id)); }} />}
          <div className="card-body-scroll"><textarea ref={(element) => { if (element) fitCardBody(element); }} className="card-body" aria-label="Notecard text" value={gridEditorCard.content} onInput={(event) => fitCardBody(event.currentTarget)} onChange={(event) => updateCard(gridEditorCard.id, { content: event.target.value })} /></div>
        </article>
      </div>}
      {editingTopic && <TopicDialog topic={editingTopic} onChange={setEditingTopic} onSave={saveTopic} onDelete={deleteTopic} onClose={() => setEditingTopic(null)} />}
      {topicSettingsOpen && <TopicSettingsPlaceholder cardView={cardView} contentMode={activeTopic.contentMode} folderId={activeTopic.folderId} folders={data.folders} homeName={data.homeName} hasStickyContent={topicStickies.some((sticky) => Boolean(sticky.content.trim()))} hasCardContent={topicCards.some((card) => Boolean(card.title.trim() || card.content.trim()))} onFolderChange={(folderId) => { if (folderId !== activeTopic.folderId) void saveTopic({ ...activeTopic, folderId }); }} onCardViewChange={changeCardView} onContentModeChange={changeTopicContentMode} onClose={() => setTopicSettingsOpen(false)} />}
      {topicColorDraft !== null && <TopicColorDialog color={topicColorDraft} onChange={setTopicColorDraft} onSave={commitTopicColor} onClose={closeTopicColor} />}
      {creatingTopic && <CreateTopicDialog draft={creatingTopic} pending={creatingTopicPending} onChange={setCreatingTopic} onCreate={confirmCreateTopic} onClose={() => { if (!creatingTopicPending) setCreatingTopic(null); }} />}
      {deleteTarget && <DeleteConfirmationDialog target={deleteTarget} pending={deletePending} onConfirm={confirmDelete} onClose={() => { if (!deletePending) setDeleteTarget(null); }} />}
    </main>
    </>
  );
}

function DeleteConfirmationDialog({ target, pending, onConfirm, onClose }: { target: DeleteTarget; pending: boolean; onConfirm: () => void; onClose: () => void }) {
  const content = target.kind === "folder"
    ? { ariaLabel: `Delete ${target.folder.name}`, title: "Delete this folder?" }
    : target.kind === "topic"
      ? { ariaLabel: `Delete ${target.topic.name}`, title: "Delete this topic?" }
    : target.kind === "sticky"
      ? { ariaLabel: "Delete sticky note", title: "Delete this sticky note?" }
      : { ariaLabel: "Delete notecard", title: "Delete this notecard?" };
  return (
    <div className="dialog-backdrop delete-confirmation-backdrop" role="presentation" onMouseDown={(event) => { if (!pending && event.currentTarget === event.target) onClose(); }}>
      <section className="topic-dialog delete-confirmation-dialog" role="alertdialog" aria-modal="true" aria-label={content.ariaLabel} onKeyDown={(event) => { if (!pending && event.key === "Escape") onClose(); }}>
        <div className="delete-confirmation-copy"><span className="delete-confirmation-icon"><Trash2 size={19} /></span><h2>{content.title}</h2></div>
        <div className="dialog-actions delete-confirmation-actions"><button autoFocus className="quiet-button" disabled={pending} onClick={onClose}>Cancel</button><button className="confirm-delete-button" disabled={pending} onClick={onConfirm}>{pending ? "Deleting…" : "Delete"}</button></div>
      </section>
    </div>
  );
}

function FolderDialog({ draft, pending, onChange, onSave, onDelete, onClose }: { draft: { id: number | null; name: string }; pending: boolean; onChange: (draft: { id: number | null; name: string }) => void; onSave: () => void; onDelete?: () => void; onClose: () => void }) {
  return (
    <div className="dialog-backdrop" role="presentation" onMouseDown={(event) => { if (!pending && event.currentTarget === event.target) onClose(); }}>
      <section className="topic-dialog folder-dialog" role="dialog" aria-modal="true" aria-labelledby="folder-dialog-title">
        <div className="dialog-header"><h2 id="folder-dialog-title" className="sr-only">{draft.id === null ? "Create folder" : "Edit folder"}</h2><button className="icon-button" disabled={pending} onClick={onClose} aria-label="Close"><X size={19} /></button></div>
        <label className="field-label"><span className="sr-only">Folder name</span><input autoFocus aria-label="Folder name" placeholder="Folder name" value={draft.name} maxLength={60} disabled={pending} onChange={(event) => onChange({ ...draft, name: event.target.value })} onKeyDown={(event) => { if (event.key === "Enter" && draft.name.trim()) onSave(); }} /></label>
        <div className="dialog-actions">{onDelete ? <button className="danger-button" disabled={pending} onClick={onDelete}><Trash2 size={16} /> Delete</button> : <span />}<div><button className="quiet-button" disabled={pending} onClick={onClose}>Cancel</button><button className="primary-button" disabled={pending || !draft.name.trim()} onClick={onSave}>{pending ? "Saving…" : draft.id === null ? "Create" : "Save"}</button></div></div>
      </section>
    </div>
  );
}

function CreateTopicDialog({ draft, pending, onChange, onCreate, onClose }: { draft: TopicDraft; pending: boolean; onChange: (draft: TopicDraft) => void; onCreate: (draft: TopicDraft) => void; onClose: () => void }) {
  return (
    <div className="dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.currentTarget === event.target) onClose(); }}>
      <section className="topic-dialog" role="dialog" aria-modal="true" aria-labelledby="create-topic-dialog-title">
        <div className="dialog-header"><h2 id="create-topic-dialog-title" className="sr-only">Create topic</h2><button className="icon-button" disabled={pending} onClick={onClose} aria-label="Close"><X size={19} /></button></div>
        <label className="field-label"><span className="sr-only">Topic name</span><input autoFocus aria-label="Topic name" placeholder="Topic name" value={draft.name} maxLength={60} disabled={pending} onChange={(event) => onChange({ ...draft, name: event.target.value })} /></label>
        <fieldset className="color-field" disabled={pending}><legend className="sr-only">Color</legend><div>{COLORS.map((color) => <button key={color} className={draft.color === color ? "active" : ""} style={{ background: color }} onClick={() => onChange({ ...draft, color })} aria-label={`Use ${color}`}>{draft.color === color && <Check size={17} strokeWidth={3} />}</button>)}</div></fieldset>
        <div className="dialog-actions create-topic-actions"><button className="quiet-button" disabled={pending} onClick={onClose}>Cancel</button><button className="primary-button" disabled={pending || !draft.name.trim()} onClick={() => onCreate({ ...draft, name: draft.name.trim() })}>{pending ? "Creating…" : "Create"}</button></div>
      </section>
    </div>
  );
}

function SettingsDialog({ onClose }: { onClose: () => void }) {
  function signOut() {
    const returnTo = `${window.location.origin}/`;
    window.location.assign(`/cdn-cgi/access/logout?returnTo=${encodeURIComponent(returnTo)}`);
  }

  return (
    <div className="dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.currentTarget === event.target) onClose(); }}>
      <section className="topic-dialog settings-dialog" role="dialog" aria-modal="true" aria-labelledby="settings-dialog-title">
        <div className="settings-dialog-header"><div><span>Notebook</span><h2 id="settings-dialog-title">Settings</h2></div><button autoFocus className="icon-button" onClick={onClose} onKeyDown={(event) => { if (event.key === "Escape") onClose(); }} aria-label="Close settings"><X size={19} /></button></div>
        <button className="settings-sign-out" onClick={signOut}><LogOut size={18} /> Sign out</button>
      </section>
    </div>
  );
}

function TopicSettingsPlaceholder({ cardView, contentMode, folderId, folders, homeName, hasStickyContent, hasCardContent, onFolderChange, onCardViewChange, onContentModeChange, onClose }: { cardView: "deck" | "grid"; contentMode: TopicContentMode; folderId: number | null; folders: FolderGroup[]; homeName: string; hasStickyContent: boolean; hasCardContent: boolean; onFolderChange: (folderId: number | null) => void; onCardViewChange: (view: "deck" | "grid") => void; onContentModeChange: (mode: TopicContentMode) => void; onClose: () => void }) {
  const [folderOpen, setFolderOpen] = useState(false);
  const folderName = folderId === null ? homeName : folders.find((folder) => folder.id === folderId)?.name ?? homeName;

  useEffect(() => {
    if (!folderOpen) return;
    const closeFolderPicker = (event: globalThis.PointerEvent) => {
      if (event.target instanceof Element && event.target.closest(".topic-folder-picker")) return;
      setFolderOpen(false);
    };
    document.addEventListener("pointerdown", closeFolderPicker);
    return () => document.removeEventListener("pointerdown", closeFolderPicker);
  }, [folderOpen]);

  return (
    <div className="dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.currentTarget === event.target) onClose(); }}>
      <section className="topic-dialog settings-dialog" role="dialog" aria-modal="true" aria-labelledby="topic-settings-placeholder-title">
        <div className="settings-dialog-header"><div><span>Topic</span><h2 id="topic-settings-placeholder-title">Settings</h2></div><button autoFocus className="icon-button" onClick={onClose} onKeyDown={(event) => { if (event.key === "Escape") onClose(); }} aria-label="Close settings"><X size={19} /></button></div>
        <div className="topic-setting-row"><div><strong>Topic content</strong></div><div className="topic-view-options topic-content-options" role="group" aria-label="Topic content"><button className={contentMode === "both" ? "active" : ""} aria-pressed={contentMode === "both"} onClick={() => onContentModeChange("both")}><LayoutGrid size={16} /> Both</button><button className={contentMode === "cards" ? "active" : ""} aria-pressed={contentMode === "cards"} disabled={hasStickyContent && contentMode !== "cards"} onClick={() => onContentModeChange("cards")}><Layers3 size={16} /> Cards</button><button className={contentMode === "stickies" ? "active" : ""} aria-pressed={contentMode === "stickies"} disabled={hasCardContent && contentMode !== "stickies"} onClick={() => onContentModeChange("stickies")}><StickyNote size={16} /> Sticky</button></div></div>
        <div className="topic-setting-row"><div><strong>Notecard layout</strong></div><div className="topic-view-options" role="group" aria-label="Notecard layout"><button className={cardView === "deck" ? "active" : ""} aria-pressed={cardView === "deck"} onClick={() => onCardViewChange("deck")}><Layers3 size={17} /> Swipe</button><button className={cardView === "grid" ? "active" : ""} aria-pressed={cardView === "grid"} onClick={() => onCardViewChange("grid")}><LayoutGrid size={17} /> Grid</button></div></div>
        <div className="topic-setting-row"><div><strong>Folder</strong></div><div className="topic-folder-picker"><button className="topic-folder-trigger" aria-label="Topic folder" aria-haspopup="menu" aria-expanded={folderOpen} onClick={() => setFolderOpen((open) => !open)}><span>{folderName}</span><ChevronDown size={15} className={folderOpen ? "is-open" : ""} /></button>{folderOpen && <div className="topic-folder-menu" role="menu"><button className={folderId === null ? "active" : ""} role="menuitem" onClick={() => { onFolderChange(null); setFolderOpen(false); }}><span>{homeName}</span>{folderId === null && <Check size={15} />}</button>{folders.map((folder) => <button className={folderId === folder.id ? "active" : ""} key={folder.id} role="menuitem" onClick={() => { onFolderChange(folder.id); setFolderOpen(false); }}><span>{folder.name}</span>{folderId === folder.id && <Check size={15} />}</button>)}</div>}</div></div>
      </section>
    </div>
  );
}

function TopicColorDialog({ color, onChange, onSave, onClose }: { color: string; onChange: (color: string) => void; onSave: () => void; onClose: () => void }) {
  return (
    <div className="dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.currentTarget === event.target) onClose(); }}>
      <section className="topic-dialog color-dialog" role="dialog" aria-modal="true" aria-labelledby="color-dialog-title">
        <div className="color-dialog-header"><h2 id="color-dialog-title">Color</h2><button className="icon-button" onClick={onClose} aria-label="Close"><X size={19} /></button></div>
        <fieldset className="color-field color-dialog-options"><legend className="sr-only">Color</legend><div>{COLORS.map((option) => <button autoFocus={option === color} key={option} className={color === option ? "active" : ""} style={{ background: option }} onClick={() => onChange(option)} aria-label={`Use ${option}`}>{color === option && <Check size={18} strokeWidth={3} />}</button>)}</div></fieldset>
        <div className="dialog-actions color-dialog-actions"><button className="quiet-button" onClick={onClose}>Cancel</button><button className="primary-button" onClick={onSave}>Save color</button></div>
      </section>
    </div>
  );
}

function TopicDialog({ topic, onChange, onSave, onDelete, onClose }: { topic: Topic; onChange: (topic: Topic) => void; onSave: (topic: Topic) => void; onDelete: (topic: Topic) => void; onClose: () => void }) {
  return (
    <div className="dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.currentTarget === event.target) onClose(); }}>
      <section className="topic-dialog" role="dialog" aria-modal="true" aria-labelledby="topic-dialog-title">
        <div className="dialog-header"><h2 id="topic-dialog-title" className="sr-only">Edit topic</h2><button className="icon-button" onClick={onClose} aria-label="Close"><X size={19} /></button></div>
        <label className="field-label"><span className="sr-only">Topic name</span><input autoFocus aria-label="Topic name" placeholder="Topic name" value={topic.name} maxLength={60} onChange={(event) => onChange({ ...topic, name: event.target.value })} /></label>
        <fieldset className="color-field"><legend className="sr-only">Color</legend><div>{COLORS.map((color) => <button key={color} className={topic.color === color ? "active" : ""} style={{ background: color }} onClick={() => onChange({ ...topic, color })} aria-label={`Use ${color}`}>{topic.color === color && <Check size={17} strokeWidth={3} />}</button>)}</div></fieldset>
        <div className="dialog-actions"><button className="danger-button" onClick={() => onDelete(topic)}><Trash2 size={16} /> Delete</button><div><button className="quiet-button" onClick={onClose}>Cancel</button><button className="primary-button" disabled={!topic.name.trim()} onClick={() => onSave({ ...topic, name: topic.name.trim() })}>Save changes</button></div></div>
      </section>
    </div>
  );
}
