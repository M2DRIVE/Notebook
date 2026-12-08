import { useState } from "react";

export default function BackupPage() {
  const [message, setMessage] = useState("Export your current data or import a Notebook JSON backup.");
  const [busy, setBusy] = useState(false);

  async function exportBackup() {
    setBusy(true);
    try {
      const response = await fetch("/api/notebook", { cache: "no-store" });
      if (!response.ok) throw new Error("Could not export the notebook.");
      const data = await response.json();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      const link = document.createElement("a");
      link.href = URL.createObjectURL(blob);
      link.download = `notebook-backup-${new Date().toISOString().slice(0, 10)}.json`;
      link.click();
      URL.revokeObjectURL(link.href);
      setMessage("Backup downloaded.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Export failed.");
    } finally {
      setBusy(false);
    }
  }

  async function importBackup(file: File) {
    if (!confirm("Replace the notebook data currently stored in this deployment?")) return;
    setBusy(true);
    try {
      const backup = JSON.parse(await file.text());
      const response = await fetch("/api/notebook", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "importBackup", backup }),
      });
      if (!response.ok) throw new Error((await response.json()).error || "Import failed.");
      setMessage("Backup imported. Return to Notebook to see your notes.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Import failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="backup-shell">
      <section className="backup-card">
        <img src="/notebook-icon-v3.svg" alt="" />
        <p className="eyebrow">Notebook utility</p>
        <h1>Backup &amp; restore</h1>
        <p>{message}</p>
        <div className="backup-actions">
          <button className="primary-button" disabled={busy} onClick={exportBackup}>Export JSON</button>
          <label className="backup-import">
            Import JSON
            <input disabled={busy} type="file" accept="application/json,.json" onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void importBackup(file);
              event.target.value = "";
            }} />
          </label>
        </div>
        <a href="/">Return to Notebook</a>
      </section>
    </main>
  );
}
