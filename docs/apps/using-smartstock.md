# Using SmartStock

This guide covers the shared SmartStock workspace. Available pages and actions
depend on the account role and the permissions assigned by the store admin.

## Create an account and sign in

1. Open SmartStock and choose **Register** if your store has an account key.
2. Enter the store details and the 18-character product key.
3. Verify the account email using the code sent to that inbox.
4. Create a password with at least eight characters, including an uppercase
   letter, a number, and a symbol.
5. Sign in with the email and password. If you are staff, ask your admin to
   create an individual account and grant the required pages.

Use **Forgot password** if needed; check spam or junk mail for the verification
message. Do not share an admin password with staff.

## First use and roles

An admin should sign in first and complete any required store database setup.
The app verifies the PostgreSQL connection and applies its required schema
migrations before enabling store operations. Managers and employees should use
their own accounts after the admin has completed setup.

An admin normally sees the Dashboard and Settings. Staff see only the pages
allowed for their account. If a page is missing or access is denied, ask the
store admin to review your account permissions.

## Dashboard

Use the Dashboard to review low-stock alerts, sales targets, target progress,
and team accounts. Replenish products that are at or below their reorder
threshold in **Inventory**. Admins can add teammates and assign their access.

## Point of Sale

1. Search for a product by name, SKU, or barcode, or use a supported camera or
   USB barcode scanner.
2. Add products to the cart. Adjust quantities or remove a line before
   checkout. Product sale increments and available stock are enforced.
3. Choose an offered payment method, such as cash, M-Pesa, or customer credit.
4. Enter the amount received when requested, review the total, and complete the
   sale.
5. Print the receipt if a printer is available.

Allow camera access when prompted. If scanning fails, use the product search
field or enter the barcode/SKU manually.

## Inventory

Search the catalogue, add or edit products, and maintain product identifiers,
prices, stock quantities, units, and low-stock thresholds. Use **Import CSV**
for supported bulk imports. Confirm the store and column data before importing;
incorrect product or quantity data can affect sales and stock reports.

## Business Operations

Use the Operations page to record stock movements (such as receipts, count
adjustments, damaged items, or returns), due expenses, supplier payments, and
customer-credit collections. Review the selected workflow tab before saving a
record.

## Sales and Reports

The Sales page supports manual sale entry and sales summaries. Reports let
authorized users select a date range and review revenue, tax, gross and net
profit, balances, and available forecasts. Forecasts are estimates: review the
displayed assumptions and limitations before using them for decisions.

## Settings

Depending on your role, Settings may let you choose a theme and business type,
edit business contact information, control alerts, change your password, or
configure integrations. Only enter payment-provider credentials on the trusted
SmartStock site and only if you are authorized to manage that integration.

## Backups

Use **Backup & Restore** to export or import a SmartStock backup when that
feature is available to your role.

- Export backups regularly, especially before major changes.
- Store backup files in a private, access-controlled location. They can contain
  sensitive business information.
- Do not share a backup in public chats, email lists, or an external website.
- Restore only a file you trust and only into the intended SmartStock workspace.

## Connectivity and offline use

The hosted web and Android experience requires an available connection to the
SmartStock API and the store database for sign-in and store operations. The
Windows desktop app also has local SQLite data for supported employee/offline
workflows; some pending work can synchronize after connectivity returns. Do
not assume every page or operation is available offline. Confirm that queued
work has synchronized before relying on another device.

## Guided tours and help

SmartStock may show a page guide the first time you open a screen. Use its
**Continue**, **Stay here**, or **Finish** actions to move through or close the
guide. Help/guide buttons can replay a tour.

## Protect your account

- Use a unique password and do not share accounts.
- Sign out on shared devices and do not enable **Remember me** on a public
  computer.
- Download installers and APKs only from the official links in the
  [download-link guide](../website-download-links.md).
- Keep backups private and report suspicious or unexpected update prompts to
  your administrator.
