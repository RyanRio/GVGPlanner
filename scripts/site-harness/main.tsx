import "./seed";
import ReactDOM from "react-dom/client";
import "../../src/styles.css";
import "../../src/touch.css";
import "../../src/phone.css";
import App from "../../src/App";
import { applyStoredTheme } from "../../src/ThemeToggle";
applyStoredTheme();
ReactDOM.createRoot(document.getElementById("root")!).render(<App />);
