import { createRoot } from "react-dom/client";
import { useApp } from "@modelcontextprotocol/ext-apps/react";

// Smoke test only — proves the build pipeline before prompt 4 builds the
// real OrdersTable/SalesChart/OrderForm widgets.
function HelloWidget() {
	const { isConnected, error } = useApp({
		appInfo: { name: "HelloWidget", version: "0.1.0" },
		capabilities: {},
	});

	if (error) return <div>Error: {error.message}</div>;
	return <div>Hello from a widget — connected to host: {String(isConnected)}</div>;
}

createRoot(document.getElementById("root")!).render(<HelloWidget />);