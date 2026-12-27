// Chromium 63: no flex gap, no inset, no aspect-ratio. Colours come from the app tokens with fallbacks.
export const css = `
html.hbp-on,html.hbp-on body{background:transparent!important;overflow:hidden!important}
html.hbp-on.hbp-plane body>*:not(.hbp){visibility:hidden!important}
.hbp{position:fixed;top:0;left:0;right:0;bottom:0;z-index:2147483000;background:#000;color:#fff;font-family:inherit;font-size:16px;line-height:1.35;-webkit-user-select:none;user-select:none;overflow:hidden}
.hbp-plane .hbp{background:transparent}
.hbp.tv{font-size:28px}
.hbp *{box-sizing:border-box}
.hbp object,.hbp video{position:absolute;top:0;left:0;width:100%;height:100%}
.hbp video{background:#000;object-fit:contain}
.hbp .ui{position:absolute;top:0;left:0;right:0;bottom:0;opacity:0;transition:opacity .22s ease;pointer-events:none}
.hbp.show .ui{opacity:1}
.hbp.show .ui .hit{pointer-events:auto}
.hbp.idle{cursor:none}
.hbp .top{position:absolute;top:0;left:0;right:0;padding:2.4em 3.4em 5em;background:linear-gradient(rgba(8,8,9,.82),rgba(8,8,9,0));display:flex;align-items:flex-start}
.hbp .ttl{flex:1;min-width:0}
.hbp .t1{font-size:1.45em;font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.hbp .t2{margin-top:.2em;opacity:.78;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.hbp .clock{margin-left:2em;opacity:.85;font-variant-numeric:tabular-nums}
.hbp .bot{position:absolute;left:0;right:0;bottom:0;padding:6em 3.4em 2.2em;background:linear-gradient(rgba(8,8,9,0),rgba(8,8,9,.9))}
.hbp .bar{position:relative;display:block;height:2em;cursor:pointer;outline:0;background:none;overflow:visible}
.hbp .bar i{position:absolute;left:0;top:50%;height:.3em;margin-top:-.15em;border-radius:.3em;background:rgba(255,255,255,.24);width:100%}
.hbp .bar .buf{background:rgba(255,255,255,.3);width:0}
.hbp .bar .fill{background:var(--amber,#ffb648);width:0}
.hbp .bar b{position:absolute;top:50%;left:0;width:1em;height:1em;margin:-.5em 0 0 -.5em;border-radius:50%;background:#fff;box-shadow:0 0 0 0 rgba(242,166,59,.5);transition:box-shadow .15s}
.hbp .bar.f b{box-shadow:0 0 0 .38em rgba(242,166,59,.55)}
.hbp .bar.live b,.hbp .bar.live .fill,.hbp .bar.live .marks{display:none}
.hbp .bar .segs{position:absolute;left:0;right:0;top:50%;height:.3em;margin-top:-.15em;border-radius:.3em;overflow:hidden;pointer-events:none}
.hbp .bar .segs u,.hbp .spanel .sstrip u{position:absolute;top:0;bottom:0;min-width:2px;background:rgba(255,226,180,.72)}
.hbp .bar.live .segs{display:none}
.hbp .bar .marks{position:absolute;left:0;right:0;top:50%;height:0}
.hbp .bar .marks s{position:absolute;top:0;width:.22em;height:.62em;margin:-.31em 0 0 -.11em;border-radius:.11em;background:rgba(255,255,255,.85);box-shadow:0 0 0 .06em rgba(0,0,0,.45)}
.hbp .bar .marks.eq s{height:.3em;margin-top:-.15em;background:rgba(0,0,0,.55);box-shadow:none}
.hbp .bar.seek .fill{opacity:.55}
.hbp .bar.pm .marks s{background:var(--amber,#ffb648);height:.9em;margin-top:-.45em;box-shadow:0 0 0 .06em rgba(0,0,0,.6)}
.hbp .bar.pm b{box-shadow:0 0 0 .38em rgba(242,166,59,.35)}
.hbp .bar.seek b{box-shadow:0 0 0 .38em rgba(242,166,59,.55)}
.hbp .bar .tip{position:absolute;bottom:2.1em;left:0;padding:.3em .7em;border-radius:.5em;background:rgba(18,18,20,.94);white-space:nowrap;font-variant-numeric:tabular-nums;-webkit-transform:translateX(-50%);transform:translateX(-50%);opacity:0;transition:opacity .12s;pointer-events:none}
.hbp .bar .tip.on{opacity:1}
.hbp .times{display:flex;justify-content:space-between;align-items:baseline;font-variant-numeric:tabular-nums;opacity:.92}
.hbp .times span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.hbp .times .ends{flex:2;text-align:center;opacity:.85}
.hbp .times span:last-child{text-align:right}
.hbp .sline{margin-top:.35em;font-size:.8em;opacity:.78;font-variant-numeric:tabular-nums;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.hbp .sline:empty{display:none}
.hbp .spanel{position:absolute;top:7.2em;right:3.4em;width:22em;max-width:80%;padding:1em 1.3em 1.2em;border-radius:1em;background:rgba(18,18,20,.88);font-size:.85em;font-variant-numeric:tabular-nums;display:none;pointer-events:none}
.hbp .spanel.on{display:block}
.hbp .spanel h3{margin:0 0 .6em;font-size:1.05em}
.hbp .spanel p{margin:0;opacity:.75}
.hbp .spanel .srow{display:flex;justify-content:space-between;align-items:baseline;padding:.18em 0}
.hbp .spanel .srow span{opacity:.7;margin-right:1em;flex:none}
.hbp .spanel .srow b{font-weight:600;text-align:right;min-width:0}
.hbp .spanel .scap{margin-top:.7em;font-size:.85em;opacity:.6}
.hbp .spanel .sstrip{position:relative;height:.55em;margin-top:.35em;border-radius:.3em;background:rgba(255,255,255,.14);overflow:hidden}
.hbp .spanel .sstrip u{background:var(--amber,#ffb648);opacity:.85}
.hbp .spanel .sstrip b{position:absolute;top:0;bottom:0;width:2px;margin-left:-1px;background:#fff}
.hbp button.sel{box-shadow:inset 0 -.18em 0 var(--amber,#ffb648)}
.hbp .mid .part{margin-top:.35em;font-weight:600;color:var(--amber,#ffb648)}
.hbp .mid .end{margin-top:.25em;opacity:.8}
.hbp .err .kept{margin-top:-.8em;color:var(--amber,#ffb648)}
.hbp .btns{display:flex;align-items:center;margin-top:.8em}
.hbp .sp{flex:1}
.hbp button{font:inherit;color:#fff;background:rgba(255,255,255,.1);border:0;border-radius:.7em;height:2.7em;min-width:2.7em;padding:0 .85em;margin-right:.5em;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;white-space:nowrap;outline:0;transition:background .15s,color .15s,transform .15s}
.hbp button svg{width:1.35em;height:1.35em;fill:currentColor;display:block}
.hbp button span{margin-left:.5em}
.hbp button:hover{background:rgba(255,255,255,.2)}
.hbp button.f{background:#fff;color:#0a0a0b;transform:scale(1.06)}
.hbp button[hidden]{display:none}
.hbp .mid{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);text-align:center;pointer-events:none;opacity:0;transition:opacity .15s;max-width:80%}
.hbp .mid.on{opacity:1}
.hbp .ring{width:4em;height:4em;margin:0 auto .7em;border-radius:50%;border:.28em solid rgba(255,255,255,.2);border-top-color:var(--amber,#ffb648);animation:hbp-s .9s linear infinite}
@keyframes hbp-s{to{transform:rotate(360deg)}}
.hbp .big{font-size:2.6em;font-weight:700;font-variant-numeric:tabular-nums;text-shadow:0 2px 18px rgba(0,0,0,.8)}
.hbp .subs{position:absolute;left:8%;right:8%;bottom:6%;text-align:center;font-size:1.75em;font-weight:600;white-space:pre-line;text-shadow:0 0 6px #000,0 2px 4px #000,0 0 2px #000;transition:bottom .2s;pointer-events:none}
.hbp.show .subs{bottom:26%}
.hbp .menu{position:absolute;top:0;right:0;bottom:0;width:24em;max-width:88%;padding:2.4em 1.4em;background:rgba(18,18,20,.97);overflow-y:auto;transform:translateX(102%);transition:transform .22s ease;visibility:hidden}
.hbp .menu.on{transform:none;visibility:visible}
.hbp .menu h3{margin:0 0 .7em .6em;font-size:1.15em}
.hbp .menu button{display:flex;width:100%;justify-content:flex-start;margin:0 0 .35em;background:transparent;height:auto;min-height:2.7em;padding:.5em .9em;white-space:normal;text-align:left}
.hbp .menu button.f{background:#fff;transform:none}
.hbp .menu button:before{content:'';width:.6em;height:.6em;border-radius:50%;margin-right:.8em;flex:none;background:transparent}
.hbp .menu button.sel:before{background:var(--amber,#ffb648)}
.hbp .err{position:absolute;top:0;left:0;right:0;bottom:0;display:none;align-items:center;justify-content:center;background:rgba(8,8,9,.94);text-align:center;padding:2em}
.hbp .err.on{display:flex}
.hbp .err p{margin:.5em auto 1.4em;max-width:34em;opacity:.85}
.hbp .err h2{margin:0;font-size:1.6em}
.hbp .err button{margin:0 .3em .5em}
.hbp .next{position:absolute;right:3.4em;bottom:11em;padding:1.1em 1.3em;border-radius:1em;background:rgba(22,22,24,.95);display:none;max-width:24em}
.hbp .next.on{display:block}
.hbp .next div{margin:.2em 0 .8em;font-weight:700}
@media(max-width:700px){.hbp .times{-webkit-flex-wrap:wrap;flex-wrap:wrap}.hbp .times span{flex:1 1 40%}.hbp .times .ends{-webkit-order:3;order:3;flex-basis:100%;text-align:left;font-size:.9em}.hbp .top{padding:1.2em 1.2em 4em}.hbp .bot{padding:4em 1.2em 1em}.hbp button span{display:none}.hbp .next{right:1.2em}.hbp .sline{white-space:normal}.hbp .spanel{top:5em;right:1.2em}}
`;
