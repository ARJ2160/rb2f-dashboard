# Marketplace reports

Open **Ingest**, choose a brand and marketplace, and put each CSV or spreadsheet in the slot matching its report. Select the exact first and last day of the export. Use a new batch for a different date range. Wait for sync to finish and open the same brand and marketplace on the dashboard.

Every marketplace below opens with **Account Overview**. It compares month to date with the same days last month and the last seven days with the previous seven. Use **Compare periods** for two custom ranges. DSR shows daily sales, DUR shows units or revenue by product and date, and Category lets you open the underlying daily product rows. Add the FSN, style or SKU mapper for product categories and the campaign mapper for campaign categories. Unmapped rows remain in the totals.

| Marketplace | Sales inputs | Advertising inputs | Additional views |
| --- | --- | --- | --- |
| Flipkart | Traffic for gross sales, units and combined traffic. Earn More for returns, cancellations and net results. | Campaign, Consolidated FSN, Placement Performance, Search Term, Keyword | Placements, Search Terms |
| Myntra | Total Sales by style and date or a state summary. State totals appear in DSR. | Campaign, Product, Placement, Keyword Targeting Search Term, Product Targeting, Platform Top Search Terms | Placements, Search Terms |
| Nykaa | Fashion MIS and Seller Portal Sales. For the same SKU and day, Seller Portal takes priority. | Ad Report, SKU Report, Placement, SKU SOV | Placements |
| Meesho | Business Report for gross sales and Orders for delivered, returned, cancelled and RTO units. With only Orders, DUR opens on net units. | Account-level POC figures when entered through the existing manual ads API. No ad file is required. | None |
| FirstCry | Sales Report | Performance Product, Performance Category, Performance Keyword | Search Terms shows keywords from Performance Keyword |

## Mapper uploads

Keep the default `Sheet1` name or use any tab name. The importer finds the header in the first 100 nonblank rows. Header matching ignores case, spacing, punctuation and underscores.

| Marketplace | Identifier | Category |
| --- | --- | --- |
| Myntra | Style ID. Keep Seller SKU Code for size variants. | Category or Article Type |
| Nykaa | Marketplace SKU Code takes priority over Manufacture SKU Code. | Category |
| FirstCry | Product ID, Product Code or SKU | Category or Category Name |
| Meesho | Supplier SKU ID or SKU | Category or Subcategory |

Title and Selling Price are optional. MRP is a list price. Campaign mappers use Campaign Name and Category on Myntra, Nykaa and FirstCry. A successful mapper import replaces that brand's previous mapping for that marketplace and type. Missing categories appear as `UNMAPPED`. A mapper with no valid identifier and category pairs leaves the previous mapping intact.

For Myntra order-line exports, gross sales use Final Amount across all order statuses. When there is no quantity column, each order line counts as one unit. Repeated headers are ignored. If a Style ID is missing from the mapper, the dashboard checks for a unique, exact Seller SKU Code match. Remaining rows keep their original Style ID and use the sales report's Article Type when available. Updating the mapper updates historical matches.

## Meesho business reports

Upload the unmodified workbook under **Business Report**. The importer reads Order Date, SKU, Quantity, Product Name, Customer State, Brand Category (including the export spelling `Brand Catageory`) and Reason for Credit Entry. Only rows with order data contribute to totals. The date range comes from the rows even when the filename spans a longer period.

- Gross sales include all statuses. Supplier Discounted Price times Quantity gives the line amount. A blank discounted price falls back to Supplier Listed Price. An explicit Revenue or GMV column already contains line totals.
- Net sales include delivered orders only. The dashboard tracks returns, cancellations and RTO separately. If a separate Orders report covers the same SKU and day, its status totals take priority. Importing the BR again preserves that priority.
- The SKU mapper takes priority for categories. Otherwise a single known category for the exact SKU fills missing categories, including zero placeholders. Products with no unique match remain in totals under `UNMAPPED`.
- DSR includes gross sales by customer state. An ad order tag alone supplies no spend. Advertising figures still come from the account-level POC feed.

## Reading the figures

- Only complete export windows inside the selected dates count. Use the **Export** selector to match an upload. A multi-day summary contributes to totals and has no fabricated daily split. State summaries without Style IDs cannot populate the product pivot.
- The five Flipkart ad files upload independently. Repeating a report type for the same brand and exact window replaces that summary. For overlapping summaries, the widest window takes priority and the report flags excluded windows. Upload non-overlapping periods for complete coverage.
- Product advertising drives sales and category reports, with campaign totals as a fallback for the same window. FirstCry prefers Performance Category when present. Search terms, keywords, placements and share-of-voice exports never add a second copy of ad spend. Myntra daily style sales take priority over intersecting state summaries.
- Traffic impressions and clicks already include Flipkart advertising. Search Terms uses shopper queries on Flipkart and Myntra. The separate Flipkart Keyword and Myntra platform demand reports are stored independently.
- Search, sort and filter before paging. Totals include all matching rows. Comparison values follow the same term even if its rank changes.

## Release and verification

Apply migrations through `0026_meesho_br_details` with the existing migration workflow. Update both the API and the sync worker. **Sync now** retries skipped and failed files. **Re-ingest all** also reprocesses files that were already stored under earlier rules.

For an integration check, use a disposable PostgreSQL database named `rb2f_market_check` on `127.0.0.1` with no socket override. Set `DATABASE_URL` for that process, run `bun run db:migrate` at the repository root, then run `bun scripts/check-marketplaces.ts` in `apps/api`. It imports generated CSV fixtures under the test profile and exercises the HTTP reports without accessing GCS.
