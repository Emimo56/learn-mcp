import { useState } from "react";
import { createRoot } from "react-dom/client";
import { useApp } from "@modelcontextprotocol/ext-apps/react";

interface Order {
	orderId: string;
	orderDate: string;
	customerName: string;
	total: number;
}

function OrdersTableWidget() {
	// null = no result yet; [] = the tool ran and genuinely found nothing.
	const [orders, setOrders] = useState<Order[] | null>(null);

	const { error } = useApp({
		appInfo: { name: "OrdersTable", version: "0.1.0" },
		capabilities: {},
		onAppCreated: (app) => {
			// addEventListener, not the deprecated app.ontoolresult = ... setter.
			app.addEventListener("toolresult", (params) => {
				const data = params.structuredContent as { orders: Order[] } | undefined;
				setOrders(data?.orders ?? []);
			});
		},
	});

	if (error) return <div>Error: {error.message}</div>;
	if (orders === null) return <div>Loading orders…</div>;
	if (orders.length === 0) return <div>No orders found.</div>;

	return (
		<table>
			<thead>
				<tr>
					<th>Order</th>
					<th>Date</th>
					<th>Customer</th>
					<th>Total</th>
				</tr>
			</thead>
			<tbody>
				{orders.map((o) => (
					<tr key={o.orderId}>
						<td>{o.orderId}</td>
						<td>{o.orderDate}</td>
						<td>{o.customerName}</td>
						<td>{o.total.toFixed(2)}</td>
					</tr>
				))}
			</tbody>
		</table>
	);
}

createRoot(document.getElementById("root")!).render(<OrdersTableWidget />);

