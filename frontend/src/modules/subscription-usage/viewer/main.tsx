import { createRoot } from "react-dom/client";

import { Viewer } from "./Viewer";
import { viewerLocale, viewerText } from "./viewerText";
import "./viewer.css";

document.documentElement.lang = viewerLocale;
document.title = viewerText("subscription.title");
createRoot(document.getElementById("viewer")!).render(<Viewer />);
