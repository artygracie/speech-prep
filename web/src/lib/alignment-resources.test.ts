import { expect, it } from "vitest";
import { alignNeedlemanWunsch, tokeniseScript, tokeniseTranscript } from "./alignment";
const MATCH=2, PREFIX=1, MISMATCH=-1, GAP=-1;
type Pair = { s: number | null; t: number | null };
function score(a:string,b:string) { return a===b ? MATCH : a.length>=3 && b.length>=3 && (a.startsWith(b.slice(0,3)) || b.startsWith(a.slice(0,3))) ? PREFIX : MISMATCH; }
function tokens(a:string[],b:string[]) { return [tokeniseScript([{id:"s",position:0,body:a.join(" "),targetSeconds:60}]), tokeniseTranscript(b.map((word,i)=>({word,startMs:i*400,endMs:i*400+200})))] as const; }
function reference(
  scriptTokens: Parameters<typeof alignNeedlemanWunsch>[0],
  transcriptTokens: Parameters<typeof alignNeedlemanWunsch>[1],
): Pair[] {
  const n = scriptTokens.length;
  const m = transcriptTokens.length;
  if (n === 0 || m === 0) return [];

  // Use a flat Int32Array for the DP grid. Score range is bounded by
  // (n+m) * MATCH < 2^31 for any realistic speech, so int math is safe.
  const dp = new Int32Array((n + 1) * (m + 1));
  const stride = m + 1;
  // Initialize edges with gap penalty.
  for (let i = 0; i <= n; i++) dp[i * stride] = i * GAP;
  for (let j = 0; j <= m; j++) dp[j] = j * GAP;

  for (let i = 1; i <= n; i++) {
    const sTok = scriptTokens[i - 1].token;
    for (let j = 1; j <= m; j++) {
      const tTok = transcriptTokens[j - 1].token;
      const diag = dp[(i - 1) * stride + (j - 1)] + score(sTok, tTok);
      const up = dp[(i - 1) * stride + j] + GAP;
      const left = dp[i * stride + (j - 1)] + GAP;
      dp[i * stride + j] = Math.max(diag, up, left);
    }
  }

  // Traceback.
  const pairs: Pair[] = [];
  let i = n;
  let j = m;
  while (i > 0 && j > 0) {
    const here = dp[i * stride + j];
    const sTok = scriptTokens[i - 1].token;
    const tTok = transcriptTokens[j - 1].token;
    const diag = dp[(i - 1) * stride + (j - 1)] + score(sTok, tTok);
    const up = dp[(i - 1) * stride + j] + GAP;
    if (here === diag) {
      pairs.push({ s: i - 1, t: j - 1 });
      i--; j--;
    } else if (here === up) {
      pairs.push({ s: i - 1, t: null });
      i--;
    } else {
      pairs.push({ s: null, t: j - 1 });
      j--;
    }
  }
  while (i > 0) { pairs.push({ s: --i, t: null }); }
  while (j > 0) { pairs.push({ s: null, t: --j }); }
  pairs.reverse();
  return pairs;
}


it("preserves exact legacy traceback for gaps, repeats and prefix ties", () => {
  let seed=42; const pick=()=> { seed=(seed*1664525+1013904223)>>>0; return ["run","runner","cat","dog","dog","hello"][seed%6]; };
  for(let i=0;i<100;i++) { const [a,b]=tokens(Array.from({length:i%19+1},pick),Array.from({length:i%23+1},pick)); expect(alignNeedlemanWunsch(a,b)).toEqual(reference(a,b)); }
});
it("handles a 60 minute 9000-word take within a bounded grid", () => {
  const [a,b]=tokens(Array(9000).fill("hello"),Array(9000).fill("hello"));
  const result=alignNeedlemanWunsch(a,b); expect(result).toHaveLength(9000); expect(result.at(-1)).toEqual({s:8999,t:8999});
},15000);
it("rejects excessive work before allocating and never fabricates recall",()=> {
  const [a,b]=tokens(Array(10000).fill("a"),Array(10000).fill("a")); expect(()=>alignNeedlemanWunsch(a,b)).toThrow("too large to compare safely");
});
