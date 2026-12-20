import { PanelView } from "../ui/panel";
import { browserTransport, demoTransport } from "../ui/transport";
import { isDemoPage } from "../ui/transport";

const root = document.getElementById("app")!;
const transport = isDemoPage() ? demoTransport() : browserTransport();
const view = new PanelView(root, transport);
void view.init();
