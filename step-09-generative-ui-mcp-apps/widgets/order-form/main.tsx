import { useState } from "react";
import { createRoot } from "react-dom/client";
import { useApp } from "@modelcontextprotocol/ext-apps/react";

type Status =
	| { kind: "idle" }
	| { kind: "submitting" }
	| { kind: "success"; orderId: string; total: number }
	| { kind: "error"; message: string };

function OrderFormWidget() {
	const [customerId, setCustomerId] = useState("");
	const [productId, setProductId] = useState("");
	const [quantity, setQuantity] = useState("1");
	const [status, setStatus] = useState<Status>({ kind: "idle" });

	const { app, error } = useApp({
		appInfo: { name: "OrderForm", version: "0.1.0" },
		capabilities: {},
	});

	if (error) return <div>Error: {error.message}</div>;

	async function handleSubmit(e: React.FormEvent) {
		e.preventDefault();
		if (!app) return;
		setStatus({ kind: "submitting" });

		const result = await app.callServerTool({
			name: "create_order",
			arguments: { customerId, items: [{ productId, quantity: Number(quantity) }] },
		});

		if (result.isError) {
			const message = (result.content[0] as { text: string }).text;
			setStatus({ kind: "error", message });
			return;
		}

		const data = result.structuredContent as { orderId: string; total: number };
		setStatus({ kind: "success", orderId: data.orderId, total: data.total });
	}

	return (
		<form onSubmit={handleSubmit}>
			<label>
				Customer ID
				<input value={customerId} onChange={(e) => setCustomerId(e.target.value)} required />
			</label>
			<label>
				Product ID
				<input value={productId} onChange={(e) => setProductId(e.target.value)} required />
			</label>
			<label>
				Quantity
				<input type="number" min="1" value={quantity} onChange={(e) => setQuantity(e.target.value)} required />
			</label>
			<button type="submit" disabled={status.kind === "submitting"}>
				{status.kind === "submitting" ? "Placing order…" : "Place order"}
			</button>

			{status.kind === "success" && <p>Order {status.orderId} created, total {status.total.toFixed(2)}.</p>}
			{status.kind === "error" && <p>Error: {status.message}</p>}
		</form>
	);
}

createRoot(document.getElementById("root")!).render(<OrderFormWidget />);