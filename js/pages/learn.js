// Learn: a short beginner guide. Static content; key words open glossary pop-ups.
import { term } from '../terms.js';

const TOPICS = [
  ['start', 'Start here', `
    <p>Trend Radar looks at prices to answer two questions: <b>which stocks are moving in a clear direction</b>, and <b>has anything just changed</b>. It does not know anything about a company's products, profits or debts, and it cannot see the future.</p>
    <p>A sensible way to use it:</p>
    <ol>
      <li><a href="#/">Overview</a>: is the market as a whole healthy or weak right now?</li>
      <li><a href="#/scanner">Scanner</a>: which stocks are in strong trends or just fired a signal?</li>
      <li>Stock page: look at the chart, read "What the chart says now", and check how each signal worked on that stock before.</li>
      <li><a href="#/signals">Signal check</a>: before trusting any signal, see whether it has beaten ${term('baseline', 'a random day')} at all.</li>
    </ol>
    <p class="note">Nothing here is a recommendation. It is a tool for learning to read charts and for finding things worth a closer look.</p>`],
  ['trend', 'Trend', `
    <p>A <b>${term('trend')}</b> is the general direction a price has been moving. In an <b>${term('uptrend')}</b> the price keeps making higher highs and higher lows; in a <b>${term('downtrend')}</b> the opposite. Trends matter because they tend to persist for a while: a stock that has been rising for months is more likely to keep rising next month than one that has been falling. "More likely" is far from "certain".</p>
    <p>Trend Radar labels a stock <b>▲ Uptrend</b> when price &gt; ${term('50-day-average', '50-day average')} &gt; ${term('200-day-average', '200-day average')}, <b>▼ Downtrend</b> when price &lt; 50-day &lt; 200-day, and <b>${term('mixed-trend', '◆ Mixed')}</b> otherwise.</p>`],
  ['ma', 'Moving averages (50-day, 200-day)', `
    <p>A <b>${term('moving-average', 'moving average')}</b> is the average ${term('close', 'closing price')} over the last N days, recalculated every day. It smooths out the daily noise so you can see the direction.</p>
    <ul>
      <li><b>${term('20-day-average', '20-day')}</b>: about one month. Follows the price closely.</li>
      <li><b>${term('50-day-average', '50-day')}</b>: about a quarter. The "medium-term trend".</li>
      <li><b>${term('200-day-average', '200-day')}</b>: almost a year. The line most investors use to separate long-term uptrends from downtrends.</li>
    </ul>
    <p>Price above a rising average = buyers have been in control over that period. A <b>${term('golden-cross')}</b> is the 50-day rising above the 200-day; a <b>${term('death-cross')}</b> is the reverse. Averages always ${term('lagging-indicator', 'lag')}: they confirm a change after it has started.</p>
    <p><b>${term('bollinger-bands', 'Bollinger bands')}</b> are drawn two ${term('standard-deviation', 'standard deviations')} above and below the 20-day average. They widen when the price is jumpy and narrow when it is calm; a price outside the bands is unusually far from its recent average.</p>`],
  ['rsi', 'RSI', `
    <p>The <b>${term('rsi', 'Relative Strength Index')}</b> is a 0–100 speedometer of recent price moves (over 14 days). It compares the size of recent up days with recent down days.</p>
    <ul><li><b>Above 70 "${term('overbought')}"</b>: the price rose fast. It may pause, but strong stocks can stay above 70 for weeks.</li>
    <li><b>Below 30 "${term('oversold')}"</b>: the price fell fast. It may bounce, but weak stocks can stay below 30 too.</li></ul>
    <p>RSI tells you how stretched a move is, not which way the next move goes.</p>`],
  ['macd', 'MACD', `
    <p><b>${term('macd', 'MACD')}</b> measures ${term('momentum')}: it is the gap between a fast average (12 days) and a slow one (26 days). When the gap is growing, the move is speeding up. The <b>${term('signal-line', 'signal line')}</b> is a 9-day average of MACD itself, and the bars (${term('macd-histogram', 'histogram')}) show the distance between the two.</p>
    <p>MACD crossing above its signal line = momentum turning up; crossing below = turning down. These crosses happen often, so alone they are weak evidence.</p>`],
  ['volume', 'Volume', `
    <p><b>${term('volume', 'Volume')}</b> is how many ${term('share', 'shares')} changed hands in a day. A price move on unusually high volume means many investors (often large funds) took part, so it is more meaningful than the same move on a quiet day. Trend Radar flags a <b>${term('volume-surge', 'volume surge')}</b> when volume is at least twice its ${term('average-volume', '20-day average')} and the price moved 2% or more.</p>
    <p>High-volume days are usually caused by news, most often quarterly ${term('earnings')}. Always check the news before reading much into one.</p>`],
  ['high', '52-week high and low', `
    <p>The highest and lowest closing prices of the past year. It feels natural to think a stock at a ${term('52-week-high', '52-week high')} is "too expensive" and one at a ${term('52-week-low', 'low')} is "a bargain". Historically it has more often been the other way round: stocks near highs tend to be healthy businesses in uptrends, and stocks at lows are often there for a reason.</p>`],
  ['rs', 'Relative strength and the momentum score', `
    <p><b>${term('relative-strength', 'Relative strength')}</b> compares a stock with the market. If a stock is up 10% over three months while the ${term('sp-500', 'S&P 500')} is up 4%, it is outperforming by 6 ${term('percentage-point', 'points')}. (This is unrelated to RSI, despite the similar name.)</p>
    <p>The <b>${term('momentum-score', 'score (0–100)')}</b> ranks each stock's 3-, 6- and 12-month performance and its distance above the 200-day average against all other S&amp;P 500 stocks. 80 means "stronger than about 80% of them". It measures past momentum only; it says nothing about whether the company is good or the price is fair.</p>`],
  ['backtest', 'Backtest, win rate and baseline', `
    <p>A <b>${term('backtest')}</b> asks: "if I had acted on this signal every time in the past, what would have happened?" Trend Radar measures the return 1 week, 1 month and 3 months after each signal.</p>
    <ul>
      <li><b>${term('average-return', 'Average return')}</b>: the mean gain or loss after the signal.</li>
      <li><b>${term('win-rate', 'Win rate')}</b>: the share of cases where the price was higher afterwards.</li>
      <li><b>${term('baseline', 'Baseline')}</b>: the same numbers for <em>buying on any random day</em>. Because stocks mostly rise over time, the baseline win rate is usually well above 50%. A signal is only useful if it beats its baseline.</li>
      <li><b>${term('sample-size', 'Number of cases')}</b>: with fewer than about 10 cases the result is basically luck. Trend Radar warns you when this happens.</li>
    </ul>`],
  ['bias', 'Survivorship bias: why the past looks too good here', `
    <p>Trend Radar's data covers the companies that are in the S&amp;P 500 <b>today</b>. Companies that went bankrupt, shrank or were removed from the index over the last ten years are missing, and today's members include many that got in precisely <em>because</em> they did well. This distortion is called ${term('survivorship-bias', 'survivorship bias')}.</p>
    <p>So every historical number in this app, including the baseline, looks better than what an investor at the time would really have experienced. Treat the statistics as an optimistic picture, and compare signals with the baseline (which has the same bias) rather than with zero.</p>`],
  ['future', 'Past patterns do not guarantee the future', `
    <p>Markets change. A pattern can work for years and then stop, especially once many people know about it. Statistics from the past describe tendencies, never certainties, and a 60% win rate still means losing 4 times in 10.</p>
    <p>Also remember what ${term('backtest', 'backtests')} leave out: trading costs, taxes, the gap between the closing price and the price you would actually get, and your own nerves when a position is down.</p>`],
  ['index', 'Diversification and index funds: the benchmark', `
    <p><b>${term('diversification', 'Diversification')}</b> means not depending on any single company. One stock can fall 50% on bad news; a basket of 500 almost never does so overnight.</p>
    <p>An <b>${term('index-fund', 'index fund')}</b> (for example an ${term('etf', 'ETF')} that tracks the S&amp;P 500, such as SPY) buys the whole basket for a very low fee. This is the ${term('benchmark')} every stock-picking approach has to beat, and over long periods most professional investors do not beat it. For most people, a broad index fund is a sensible core holding, with individual stock ideas kept to a smaller part.</p>
    <p>That is why Trend Radar shows "vs S&amp;P 500" numbers: a stock that rose 8% while the index rose 12% did not really win.</p>`],
  ['risk', 'Position sizing and risk basics', `
    <ul>
      <li><b>Only invest money you will not need for years.</b> Stocks can fall 30–50% and take years to recover.</li>
      <li><b>Keep each ${term('position-sizing', 'position')} small.</b> A common rule of thumb is no more than about 5% of your ${term('portfolio')} in one stock, so one mistake cannot sink you.</li>
      <li><b>Decide your exit before you buy.</b> For example: "if it closes below the 200-day average, I am out." Deciding in advance is far easier than deciding in a panic. Such a planned exit is called a ${term('stop-loss')}.</li>
      <li><b>Think in losses first.</b> A 50% loss (a ${term('drawdown')}) needs a 100% gain to get back to even. Avoiding big losses matters more than catching big wins.</li>
      <li><b>Do not use ${term('leverage', 'borrowed money or options')}</b> while you are learning.</li>
      <li><b>One ${term('signal')} is not a reason.</b> Look for several things agreeing: a healthy market, a strong ${term('sector')}, an uptrend, and a sensible entry.</li>
    </ul>`],
];

let pendingTopic = null; // #/learn?topic=<id> scrolls to that section once the page is in the document

export function mounted(page) {
  const id = pendingTopic; pendingTopic = null;
  const t = id && page.querySelector('#learn-' + id);
  if (t) requestAnimationFrame(() => { t.scrollIntoView({ block: 'start' }); t.focus({ preventScroll: true }); });
}

export async function render(el, { query } = {}) {
  const want = query?.get('topic') || '';
  pendingTopic = TOPICS.some(([id]) => id === want) ? want : null;
  el.innerHTML = `
  <div class="page-head"><div><h1>Learn the basics</h1><p class="muted">A short, plain-English guide to the ideas this app uses. No hype, no secrets. Words with a dotted underline open a short explanation; every term is in the <a href="#/glossary">Glossary</a>.</p></div></div>
  <div class="learn-layout">
    <nav class="card toc" aria-label="Topics"><h2>Topics</h2><ul>${TOPICS.map(([id, t]) => `<li><a href="#/learn" data-jump="learn-${id}">${t}</a></li>`).join('')}</ul></nav>
    <div class="learn-body">${TOPICS.map(([id, t, html]) => `<section class="card prose" id="learn-${id}" tabindex="-1"><h2>${t}</h2>${html}</section>`).join('')}
      <p class="muted small">Trend Radar is an educational tool, not financial advice. If you are unsure about a financial decision, talk to a licensed adviser.</p></div>
  </div>`;
  el.addEventListener('click', (e) => {
    const j = e.target.closest('[data-jump]'); if (!j) return;
    e.preventDefault();
    const t = el.querySelector('#' + j.dataset.jump);
    if (t) { t.scrollIntoView({ behavior: 'smooth', block: 'start' }); t.focus({ preventScroll: true }); }
  });
}
