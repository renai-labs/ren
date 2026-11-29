import "./chrome.css"
import { createRoot } from "react-dom/client"
import { Workbench } from "./workbench.js"

const root = document.getElementById("root")
if (root === null) throw new Error("Missing #root element")
createRoot(root).render(<Workbench />)
