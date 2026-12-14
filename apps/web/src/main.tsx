import "./cryptoPolyfill";
import {I18nProvider} from 'react-aria-components';
import { PlanCategoryProvider } from './PlanCategories';
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./styles.css";
import "./glass-layout.css";
import "./plan-workspace.css";
import "./plan-urgency.css";
import "./plan-density.css";
import "./diary-density.css";
import "./calendar-timeline.css";
import "./social.css";
import "./ui-refinement.css";
import "./calendar-surface.css";

createRoot(document.getElementById("root")!).render(<StrictMode><I18nProvider locale="zh-CN"><PlanCategoryProvider><App /></PlanCategoryProvider></I18nProvider></StrictMode>);

import "./unified-ui.css";
import "./craft.css";
import "./foldable.css";
import "./canopy.css";
import { initFoldableWatch } from "./foldable";
initFoldableWatch();
