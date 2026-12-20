import { OptionsView } from "../ui/options";
import { browserTransport, demoTransport, isDemoPage } from "../ui/transport";

const root = document.getElementById("app")!;
const transport = isDemoPage() ? demoTransport() : browserTransport();
const view = new OptionsView(root, transport);
void view.init();
