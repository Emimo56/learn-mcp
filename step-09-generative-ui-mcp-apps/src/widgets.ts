// Each import here pulls an already-built widget's HTML in as a plain string
// *while the Worker itself is being bundled* (build time) — the Worker never
// opens a file at request time, which Cloudflare Workers can't do anyway.
// Run `npm run build:widgets` before `cf dev`/`cf deploy` so these files
// exist (the "predeploy" script does this automatically before a deploy;
// for local dev, run it by hand first).
import helloWidgetHtml from "../dist/widgets/hello/index.html?raw";
import ordersTableWidgetHtml from "../dist/widgets/orders-table/index.html?raw";
import salesChartWidgetHtml from "../dist/widgets/sales-chart/index.html?raw";
import orderFormWidgetHtml from "../dist/widgets/order-form/index.html?raw";


export { helloWidgetHtml, ordersTableWidgetHtml, salesChartWidgetHtml, orderFormWidgetHtml };