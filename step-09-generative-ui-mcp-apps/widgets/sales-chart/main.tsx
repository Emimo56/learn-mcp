import { useState } from "react";
import { createRoot } from "react-dom/client";
import { useApp } from "@modelcontextprotocol/ext-apps/react";

interface SalesRow {
	label: string;
	total: number;
}

function SalesChartWidget() {
	const [summary, setSummary] = useState<SalesRow[] | null>(null);

	const { error } = useApp({
		appInfo: { name: "SalesChart", version: "0.1.0" },
		capabilities: {},
		onAppCreated: (app) => {
			app.addEventListener("toolresult", (params) => {
				const data = params.structuredContent as { summary: SalesRow[] } | undefined;
				setSummary(data?.summary ?? []);
			});
		},
	});

	if (error) return <div>Error: {error.message}</div>;
	if (summary === null) return <div>Loading sales summary…</div>;
	if (summary.length === 0) return <div>No sales data found.</div>;

	const maxTotal = Math.max(...summary.map((s) => s.total), 1);

	return (
		<div>
			{summary.map((row) => (
				<div key={row.label} style={{ marginBottom: "8px" }}>
					<div>{row.label}: {row.total.toFixed(2)}</div>
					<div style={{ background: "#eee", width: "100%" }}>
						<div
							style={{
								background: "#4a90d9",
								width: `${(row.total / maxTotal) * 100}%`,
								height: "16px",
							}}
						/>
					</div>
				</div>
			))}
		</div>
	);
}

createRoot(document.getElementById("root")!).render(<SalesChartWidget />);