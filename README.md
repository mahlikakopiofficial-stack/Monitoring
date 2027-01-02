# Bybit Monitor

A read-only dashboard to check the market before entering a trade. Bybit USDT perpetuals, public data, no API key.

## Run on Windows
1. Install Python 3 if you do not have it (python.org, tick "Add to PATH").
2. Double-click `start.bat`. Your browser opens http://127.0.0.1:8765.
3. Keep the black window open while you use it.

## Use on your phone
**Anywhere (laptop can be off): GitHub Pages**
1. Upload all files to this repository.
2. Repository Settings > Pages > Source: Deploy from a branch > `main`, folder `/ (root)` > Save.
3. After a minute or two open `https://mahlikakopiofficial-stack.github.io/Monitoring/` on your phone, then "Add to Home screen".

A Pages site is public: anyone with the link can see the dashboard (it holds no keys or account data). A private repository needs a paid GitHub plan for Pages.

**Same Wi-Fi as the laptop:** double-click `start-phone.bat`, allow Python through Windows Firewall for private networks only, and open the address it prints.

History and order flow build only while the page is open and visible. To trade, tap **Trade on Bybit**; this monitor never places orders.

## Workspaces
Trade, Order flow, Positioning, Scanner, Multi-chart, Journal, or Show all. The box at the top switches between perpetuals and spot (USDT and USDC pairs). Spot has no funding, open interest or liquidations. The journal stays in the browser that recorded it.

## Chart
The main chart uses TradingView's open-source [Lightweight Charts](https://github.com/tradingview/lightweight-charts) (Apache 2.0, licence in `vendor/`). Drag to move, scroll or pinch to zoom, and use **Indicators** to turn layers on and off. Bubbles and liquidations on the chart build from when you open the page. The liquidity heatmap shows orders resting now, not their history.

## Chart view
The default: candles, VWAP, volume and the volume profile of the candles on screen (POC, VAH, VAL). Add more under **Indicators**. The dots beside the buttons show which feeds are arriving: a red ✕ means that data is missing.

## Order flow view
What you see follows the zoom: sell x buy at each price when zoomed in, then one net number, then coloured bars. The strip along the bottom (green up = buyers stronger, red down = sellers stronger, grey = volume only) stays at every zoom level.

Every candle holds its own volume profile (bar length = volume at that price). Candles with collected trades show red/green sell and buy bars. Older ones show blue bars marked `est.`, estimated from smaller candles with no buy/sell split; this needs 3m or higher.

The second chart view. Each candle shows market sells x buys at every price (gold border = busiest price, gold text = 3:1 imbalance), its delta and volume, and lines at the biggest buy and sell orders seen while it formed. The bars right of the newest candle are orders waiting now. Bubbles are big market orders. Use **1m or 5m**.

Past candles cannot be filled in: Bybit offers only the latest trades and no past order book. Data builds while the page is open, `*` marks a candle watched only in part, and reloading or changing asset starts again.

## Panels
| Panel | What it tells you | Limit |
|---|---|---|
| Footprint | Market sells x buys per price, 1m or 5m bars | Live only |
| Large trade tape | Big market orders as they happen | Live only |
| Positioning | Open interest, long/short account ratio, funding history, premium | Refreshes every minute |
| Key levels | Day and week open, previous day and week high/low | UTC |
| Risk calculator | Position size from the loss you accept, 1R-3R targets | Estimate; check size and liquidation price on Bybit |
| Price alerts | Sound and notification at a price | Only while the page is open and visible |
| All assets | Every live Bybit linear perpetual: search, sort, pin favourites | Refreshes every 10 seconds; no spot or inverse |
| Top cards | Price vs VWAP, value area, market buy share, near book balance | Context, not signals |
| Chart | Candles, VWAP with deviation bands, volume profile (POC, VAH, VAL) | Profile is estimated from candles |
| All timeframes | 1m to 1M: price vs VWAP, EMA 20/50, price vs POC (120 candles) | Refreshes every minute; `*` = VWAP from partial history |
| Heatmap + bubbles | Resting orders over the last 10 minutes and large market trades | Live only |
| Order book walls | Biggest resting orders near price | Orders can be cancelled at any time |
| Order flow | Delta and CVD | Live only, resets on reload, symbol or timeframe change |
| Liquidation map | Where leveraged positions might be liquidated | **Estimate.** Assumes 10x/25x/50x/100x entries from the last 500 candles |
| Real liquidations | Liquidations Bybit reports | Since you opened the page |

VWAP anchor (UTC): daily up to 1h, weekly for 2h-12h, monthly for 1D, yearly for 1W and 1M.

## Matching TradingView
Use the Bybit perpetual chart, for example `BYBIT:BTCUSDT.P`. Set VWAP's anchor to the one named in the chart title. RSI 14, MACD 12/26/9, EMA 20/50/200 and Bollinger 20/2 use standard settings. Volume profile can differ, because this one is estimated from the candles shown.

## Tests
`node --test tests/calc.test.js`

## What is saved after a refresh

Big-order bubbles, order flow inside candles, order book walls and liquidations are saved in the browser you use, separately for each market, and come back after a refresh. About 24 hours of recorded minutes are kept.

- Trades that happen while the page is closed are not recorded, apart from the latest few Bybit returns on opening. Affected candles are marked with `*`.
- Each device keeps its own record: laptop and iPhone do not share it.
- Clearing browser data or using a private window removes it.

## 1s candles, order blocks and large trades

- **1s:** built from live trades, because Bybit has no candles below 1 minute. They start from the latest trades and grow while the page is open.
- **Order blocks:** the last opposite candle before a strong move that breaks the recent high or low. A block disappears once a candle closes through it. This is a common chart rule, not data about anyone's orders.
- **Large and block trades:** diamonds for orders above the size chosen under Indicators, and for trades Bybit flags as block trades. Bybit does not say who traded, so size cannot prove an institution.

The volume profile covers one day at a time, starting at the New York open (9:30 New York time) by default, and starts again each day. Choose another start, or the candles on screen, under Indicators. On 6h and longer it covers the candles on screen. The summary strip above the chart uses the same profile.

The tag under the current price counts down to the candle close. The bar below the chart shows the date, your local time, and Bybit's 24 hour high, low and volume.

## Checking a wall

Turn on **Order book walls** under Indicators. Each wall shows its size, how long it has stood and how much has traded into it. A yellow notice appears when a nearby wall is removed without much trading. Bybit publishes only the total size at a price, not the number of orders, so this cannot prove a wall is genuine.

VWAP, the volume profile, key levels and CVD restart together when the trading day starts (New York open by default). The setting is **Trading day starts** under Indicators. Daily and longer candles keep calendar periods.

## Yesterday's levels and alerts

**Yday POC, VAH and VAL** are the volume profile of the previous trading day.

Tap **Alerts** to switch on a sound and a banner when the price reaches VWAP, today's or yesterday's POC, VAH or VAL, an order block, or a wall that has stood for 30 seconds. A level stays quiet for 5 minutes after it rings. Alerts work only while the page is open and in front; on iPhone the silent switch may mute the sound.

## Trade bubbles after a refresh

Big trades are saved in this browser, so they come back after a refresh. Trades of $50k and larger are kept first when space runs low. Trades made while the page is closed cannot be recovered, apart from the last few that Bybit still returns (1000 trades). Laptop and phone each keep their own record.

## Trade check

On the **Chart** tab, under the chart. Choose Long or Short, then enter a stop and a target (entry uses the live price if left empty). Each question shows **Agrees**, **Against** or **Neutral**. **Warning signs** lists absorption, divergence, liquidation spikes and sharp BTC moves. Absorption and divergence use only trades recorded while the page was open (divergence needs about 20 minutes).

**Save to journal** stores the readings with the trade. In **Journal**, type the exit price and tap **Close** on the trade. After closed trades, a table shows how often you won when each question agreed or was against.

## Reading the levels

**Blue solid lines** are today's VAH (top of the value area) and VAL (bottom); the **orange** line is POC, the most traded price. **Grey dashed lines** (Y-VAH, Y-POC, Y-VAL) are yesterday's. In the first hour of a new trading day today's levels are hidden, because too little has traded.
