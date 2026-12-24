import { createRoot } from "react-dom/client";
import { App } from "./app.tsx";
import "./design/index.css";

const root = document.getElementById("root");
if (root) {
  const info = await window.acta.info();
  createRoot(root).render(<App info={info} />);
}
