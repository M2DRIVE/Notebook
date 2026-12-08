import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import NotebookApp from "./App";
import BackupPage from "./BackupPage";
import "./styles.css";

const page = window.location.pathname === "/backup" ? <BackupPage /> : <NotebookApp />;

createRoot(document.getElementById("root")!).render(<StrictMode>{page}</StrictMode>);

if ("serviceWorker" in navigator && import.meta.env.PROD) {
  window.addEventListener("load", () => void navigator.serviceWorker.register("/sw.js"));
}
