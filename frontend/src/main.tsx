import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./styles.css";
import "./styles/workspace.css";
import "./styles/auth.css";
import "./styles/landing.css";

const rootElement = document.getElementById("root");
if (!rootElement) {
  throw new Error("Application mount element #root was not found.");
}

createRoot(rootElement).render(<App />);
