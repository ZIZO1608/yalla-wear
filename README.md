# Yalla Stock

The stock and sales tracker for Yalla Wear. You and Zohrab log in from your phones, see live stock for every product (hoodies, t-shirts, shorts, anything), log each sale and send the client a branded receipt.

## What it does

- **Products.** Add as many products as you want. Each one has its own price, colors, sizes, stock grid, and whether it can be printed on (with its own front and front + back print prices). There are quick-add buttons for common colors and sizes, and you can add custom ones. You can rename, add or remove anything at any time.
  - Removing a product, color or size only hides it. Old sales and receipts keep their original names and prices, and you can restore it later from Settings.
- **Stock page.** Product tabs across the top, each with a live color × size grid. A box turns red when 1 or fewer are left and yellow at 6 or more ("push sales"). Tap a box to sell it or fix the count. There's also Restock and a full history.
- **New sale.** Pick product, color, size, print and quantity. You can put several products in one sale and change the price per line (for wholesale), add a discount, mark it paid or not paid, and add a note.
  - **Gift.** Turn on "This is a gift" to add who it's for and a message (printed on the PDF, the receipt page and the WhatsApp/Instagram message), hide the prices (gift receipt), and add a gift wrap fee (default price in Settings). Any line can also be a **free gift** (0 price, stock still goes down).
- **Edit a sale.** Open a sale → **Edit sale**: change the client, number, items, prices, discount, gift, note or paid. Stock follows the change, and the PDF, receipt link and message are made again with the new details. Renaming a client in the client book can also rename them on their past receipts.
- **Wholesale.** Shops you give a login to order from **/wholesale** (for example `stock.yourdomain.com/wholesale`).
  - Give a product a **wholesale price** (and the least pieces per order) in the product editor. Only those products show on the portal.
  - **Wholesale tab → Wholesalers → Add**: shop name, contact, and a username and password. **Send login** sends them the link and password on WhatsApp.
  - They see the same color × size grid as your Stock screen, tap a box and pick how many (− / +, or +5 / +10), see what's in stock and what will be made for them, and send the order. They can change or cancel it until you accept it.
  - **What we print.** Every print needs a design: a name, a FRONT image, and a BACK image too when it's front + back. The order can't be sent until each design is complete. Several items can share one design ("Same as …"). You see the designs with their images on the order, can replace an image or rename it, and the design name shows on the to-do list.
  - **Your hoodies, our print.** On the portal's second tab they list their own pieces (hoodie, t-shirt…, color, size or "mixed sizes", how many, front or front + back) and attach their logo/design (PNG, JPG, WEBP or PDF, up to 8 files). They pay the print only — set the prices in Settings → Wholesale portal. One order can mix your hoodies and theirs. Their pieces never touch your stock.
  - When their pieces arrive, open the order and tap **Got all ✓** (or type how many came). They see "we got 30 of 40" on their dashboard. Design files can be opened and downloaded from the order; their print goes to the designer's to-do list marked "(theirs)".
  - You **Accept → Start production → Mark ready → Mark delivered** (or Reject). Accepting takes what's in stock; the rest is "to make". Rejecting or cancelling puts those pieces back.
  - **Edit order** changes anything: items, prices, discount, ready-by date, notes, paid. The invoice (PDF) is remade after every change and the wholesaler downloads it from their dashboard. **Tell them** sends a status message on WhatsApp.
  - Their dashboard shows every order, its progress, totals, what they still owe, and the history.
  - Settings → Wholesale portal: the welcome message, and whether they see exact stock counts.
- **Client contact.** One box for a phone number or an Instagram @username, and the app recognizes which one it is. Clients you've sold to before are suggested and their contact fills in.
- **Sending the receipt.** After saving there's one button:
  - **WhatsApp** opens the chat with a message and a private receipt link (the receipt image shows as a preview).
  - **Instagram** copies the message and opens the DM, so you just paste it. Instagram doesn't let apps pre-fill DMs.
  - **Share PDF / Download** are always there too.
- **Receipt link.** A branded page where the client can see and download the PDF. Links are long random codes and are hidden from Google.
- **To do (✓ button at the top).**
  - **📦 Orders (team):** every new sale and wholesale order shows up here by itself, with the client, pieces, total and paid / not paid, and the other phone gets a **🛍️ New order** notification. Tick **Delivered** when it's handed over: the sale is marked delivered (or the wholesale order moves to Delivered). A wholesale order waiting for you shows **Review & accept** instead.
  - **🎨 Designs (Zaven):** orders with a print also land here. Ticking **Design sent to print** moves the job to Zohrab and his phone gets a notification.
  - **🖨️ DTF printing (Zohrab):** ticking **Printed** tells the others it's ready to hand over.
  - Each order card shows where it is: Design to do → To print → To deliver. Late ones are marked red.
  - **Filters:** All · Sales · Wholesale · Not paid · Late · Mine, plus a search box. **Done** shows the history.
  - **Other:** tasks you add by hand for either of you, with a due date.
  - **Send this list on WhatsApp** sends the list you're looking at (with the filter). Set each person's WhatsApp in Settings → Team, where you can also change who designs and who prints.
  - Editing or cancelling a sale or order updates or removes its tasks. Every tick has Undo. A sale can also be marked delivered from the sale itself.
- **Notifications with sound.** Settings → **🔔 Notifications on this phone** (or the button on the To do page). You get one for new orders, new tasks, designs ready for printing, printed jobs, deliveries, and new or cancelled wholesale orders, even when the app is closed.
  - **iPhone:** needs iOS 16.4+, and the app must be added to the Home Screen first (Safari → Share → Add to Home Screen). Open it from the icon, then turn on notifications and tap Allow. They use the normal iPhone notification sound (Silent mode and Focus mute them). When the app is open it also plays a short chime.
  - Works on Android (Chrome) and computers too. Needs HTTPS (it's on with your Coolify domain).
- **Sales log.** Search by client, @instagram or product, filter by not paid or cancelled, mark as paid, or cancel (the stock goes back). You can export to Excel (CSV).
- **Alerts.** A stock check shows when you open the app, plus a notice after every sale when something is running out or there are too many.
- **Cost and profit.** Each product has a cost per piece (in SYP or USD), plus what front and front + back printing costs you. The product editor shows what you make per piece as you type. Every sale saves the cost on the day it was sold, so a new dollar rate or a new supplier price never changes old profit. A restock can record what that batch cost and update the product's cost.
- **Expenses.** Ads, delivery, packaging, printing, supplies, rent, salaries, other. Each one records the amount (SYP or USD with that day's rate), the date, who paid (you, Zohrab or shop cash) and a note. Deleting has an Undo.
- **Finance tab.** Pick today, 7 days, this month, last month, this year or your own dates. It shows net profit, money in, gross profit and margin, expenses, how the profit adds up, profit per product, where the money went, who paid what, what the stock on the shelf cost you and is worth, how much clients owe, best sellers, and stock that hasn't sold in 30 days. Export it to Excel too.
  - **Dollar rate:** the button at the top of Finance. New sales and dollar costs use it.
  - Wholesale orders count once they're accepted. Their pieces use today's cost (*estimated*). Printing on a wholesaler's own piece uses the print costs you set next to the dollar rate.
  - Free pieces and gifts still count their cost. Gift-wrap fees count as money in.
  - Editing a sale keeps the cost it was sold with. Only new lines or a changed print use today's cost.
  - Sales from before costs were added use today's cost and are marked *estimated*. Products with no cost are left out of the profit and named in a warning, so a missing cost never shows up as pure profit.
- **Part payments.** A new sale can be Paid, Part paid (type what they paid now) or Not paid. Each sale and wholesale order shows its payments, what is left, and an **Add a payment** button with the amount, who got the money (you, Zohrab or shop cash), the date and a note. Lists show "Part paid · X left", and the receipt says PART PAID with Paid and Left to pay. "Not paid" totals everywhere count only what is still owed. Mark as paid pays the rest; Mark as not paid removes the payments. Both, and deleting a payment, have an Undo. Sales that were already paid before this update got one payment from whoever made the sale.
- **Partners & cash** (on the Finance tab):
  - **Who holds the money:** each partner's cash and shop cash. It counts payments they got, minus the expenses and stock they paid for, plus money they put in, minus money they took out, plus or minus cash they handed over.
  - **Hand over cash** records cash one person gives another. **Fix a count** sets what someone really has, and the app saves the difference.
  - **Profit split** is 50/50 by default; tap Change to set it. Each partner card shows their share of this period's profit, what they put in and took out, and their account: what the business owes them.
  - **Put in / Take out** for each partner. A restock can also record who paid for the batch: pieces × cost comes out of their cash.
  - Every money move is listed and can be deleted with an Undo.
- **Who owes money.** Tap "Not paid" on the dashboard, or "Who owes · remind them" on Finance. You get one card per client or wholesaler, oldest debt first, with every unpaid sale and order and what's left on each. **Remind** opens WhatsApp with a ready message in Arabic and English. For Instagram, the message is copied and their chat opens. The card then shows "Reminded 2 days ago". When a payment has waited 7 days, the phones get one notification; change the number of days in Settings, or set 0 for no notifications.
- **What to order.** On the Stock screen. It looks at what sold in the last 30 days (shop sales and wholesale taken from stock; a newer shop uses at least its first week). For each size it shows how many days the stock will last and how many to order, under *Order now* (runs out before a new batch can arrive), *Order soon* and *Can wait*. Change the numbers with − / +. **Copy order** gives a list to paste to your supplier, with the cost if products have one. **It arrived — restock** opens Restock with the numbers already filled in. Set how many days an order should last (30) and how long the supplier takes (7) with "Change" or in Settings. The phones get a notification when a size needs ordering now.
- **Online catalog (`/shop`).** A public page for your Instagram bio: photos, prices and the sizes in stock right now, in Arabic and English. Clients pick color, size and print, put pieces in a bag, write their name and WhatsApp number, and send the order. It is saved in the app with a number (C12) before WhatsApp (or Instagram) opens with a ready message that carries that number. Sold-out sizes show crossed out, with "Ask if it's coming back"; sizes with only a few left show "N left" (turn that off in Settings). Add photos from **Edit product → 📸 Photos & online catalog**: tag a photo with a color and it shows when the client picks that color; ★ sets the card photo. Hide a product from the catalog with its switch, or close the whole catalog in Settings → Online catalog, where you also copy the link, set the WhatsApp number and Instagram it uses, and see visits and orders for the last 7 days. Cost, wholesale prices and exact stock counts are never shown. Photos live in `/data/catalog` next to the database; "Download backup" saves the database only, so keep the photos you upload.
- **Catalog orders.** A new catalog order sends a notification to both phones and shows a "new catalog order" card at the top of the dashboard (also in Settings → Online catalog). Each order lists the pieces, whether each one is still in stock, the client's note and number. **Make the sale** opens New sale already filled in (client, pieces at the price they saw, note, "Not paid"), and saving it closes the order. **Message** opens their WhatsApp chat with the order details; **Decline** closes it (with Undo). While an order waits, its pieces don't show on the catalog, so nobody else orders the last one; real stock only changes when the sale is made. The hold lasts 24 hours (change it in Settings, 0 = no hold). One phone can send at most 8 orders an hour.
- **Tell me when it's back.** On the catalog, a sold-out size has a "🔔 Tell me when it's back" button: the client leaves a name and WhatsApp number. When that size is back (restock, a fixed count, a cancelled sale, a declined order), both phones get one notification and the dashboard shows "N clients are waiting for a size that's back". **Waiting for sizes** (from that card, Settings → Online catalog, or a stock cell) lists each size with who asked. **Tell them** opens their WhatsApp with an "it's back, order here" message and the product link, then marks them told (with Undo); × removes someone. Sizes still sold out show how many are waiting, with a button that opens Restock filled in.
- **Client profiles.** Open a client to see what they spent, the average order, pieces bought (and how many printed), how often they come back, their spend rank, the size they usually take in each product, their favourite colors, and any catalog orders or sizes they're waiting for. The top 20 by money spent get a 👑 VIP tag with their rank; other tags are Regular (3+ orders), New client, Quiet (no order in 60+ days) and Owes. The client list shows the last order and has 👑 VIP and Quiet filters. **New sale for…** starts on the product they usually buy. The CSV export has VIP and rank columns.
- **Win-back messages.** Clients with no order in 60 days (change it in Settings → Reminders, 0 = off) show in **Win back quiet clients**: open it from the Quiet filter on Clients, a quiet client's page, Settings, or the notification the phones get when someone goes quiet. Biggest spenders come first, with their usual size (and whether it's in stock) and the products added since their last order. **Message** opens WhatsApp with a ready Arabic/English "we miss you" message: new pieces, "your size L is in stock", your offer if you wrote one (e.g. "10% off this week") and the catalog link. Instagram copies the message and opens their chat. A messaged client moves down to "Messaged in the last 14 days". The top shows how many you messaged in the last 90 days, how many came back within 30 days, and what they spent.
- **Two phones.** Stock syncs between you and Zohrab every 15 seconds, and right away when you reopen the app.
- **Settings.** Products (edit or restore), alert levels, shop phone and Instagram for the receipt, a custom logo, and **Download backup**.

The first run loads the Hoodies sheet as the opening stock (76 pieces).

## Run locally

```bash
npm install
USERS="zaven:pass1,zohrab:pass2" npm start   # http://localhost:3000
```

## Deploy with Coolify (Hostinger VPS)

1. Push this folder to a Git repo and add it in Coolify as a **Dockerfile** app. Port is `3000`.
2. Set the environment variable `USERS=zaven:STRONG_PASS,zohrab:STRONG_PASS`. Until you do, the app shows a warning and uses test passwords.
3. Add a **persistent volume** mounted at `/data`. The database and the receipts live there. Without it, every redeploy wipes everything.
4. Add a domain, for example `stock.yourdomain.com`, and turn on HTTPS. The secure login cookie and the WhatsApp link preview turn on automatically over HTTPS.
5. On each phone, open the site, then use **Add to Home Screen** (iPhone: Share → Add to Home Screen; Android: ⋮ → Install app).

## Security

- Logins are limited to 8 wrong tries per 15 minutes per device.
- Sessions last 30 days and use HttpOnly cookies, which are also Secure on HTTPS.

## Backups

Use **Settings → Download backup** every week or so. It downloads the full database, with all products, stock and sales. Everything else lives in `/data` (`yalla.db` plus `receipts/`). Back up that folder if you snapshot the server.
