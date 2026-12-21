// Wallet + trading for the Vettly terminal. Everything is signed in the user's own wallet; Vettly takes no fee and
// never touches funds. v4 pools (Pons instant launches and graduated curves) go through the Uniswap v4 Universal
// Router, the same contract the official Pons app uses; live v2 curves are traded on the curve contract itself.
import { createPublicClient, createWalletClient, custom, http, defineChain, parseEther, formatEther, formatUnits, parseAbi,
  encodeAbiParameters, encodePacked, encodeFunctionData, maxUint256 } from "viem";

const chain = defineChain({ id: 4663, name: "Robinhood Chain", nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: ["https://rpc.mainnet.chain.robinhood.com"] } }, blockExplorers: { default: { name: "Blockscout", url: "https://robinhoodchain.blockscout.com" } } });
const pub = createPublicClient({ chain, transport: http(globalThis.VETTLY_TEST_RPC) });
const ZERO = "0x0000000000000000000000000000000000000000";
const C = { router: "0x8876789976dEcBfCbBbe364623C63652db8C0904", permit2: "0x000000000022D473030F116dDEE9F6B43aC78BA3", quoter: "0xe202BB8dd524eE9C5E679e5B5809f7A373a982Ef" };
const SLIP = 1000n; // 10% in bps: launches move fast and carry taxes
const MAX160 = (1n << 160n) - 1n;

const ERC20 = parseAbi(["function balanceOf(address) view returns (uint256)", "function allowance(address,address) view returns (uint256)", "function approve(address,uint256) returns (bool)"]);
const PERMIT2 = parseAbi(["function allowance(address,address,address) view returns (uint160,uint48,uint48)", "function approve(address,address,uint160,uint48)"]);
const CURVE = parseAbi(["function buy(uint256 quoteIn, uint256 minTokensOut, address recipient) payable returns (uint256)", "function sell(uint256 tokensIn, uint256 minQuoteOut, address recipient) returns (uint256)", "function currentSnipeTaxBps(address) view returns (uint256)"]);
const QUOTER = parseAbi(["struct PoolKey { address currency0; address currency1; uint24 fee; int24 tickSpacing; address hooks; }", "struct P { PoolKey poolKey; bool zeroForOne; uint128 exactAmount; bytes hookData; }", "function quoteExactInputSingle(P params) returns (uint256 amountOut, uint256 gasEstimate)"]);
const ROUTER = parseAbi(["function execute(bytes commands, bytes[] inputs, uint256 deadline) payable"]);
const KEY = [{ name: "currency0", type: "address" }, { name: "currency1", type: "address" }, { name: "fee", type: "uint24" }, { name: "tickSpacing", type: "int24" }, { name: "hooks", type: "address" }];
const SINGLE = [{ type: "tuple", components: [{ name: "poolKey", type: "tuple", components: KEY }, { name: "zeroForOne", type: "bool" }, { name: "amountIn", type: "uint128" }, { name: "amountOutMinimum", type: "uint128" }, { name: "minHopPriceX36", type: "uint256" }, { name: "hookData", type: "bytes" }] }];

let wallet;
export async function connect() {
  const [account] = await window.ethereum.request({ method: "eth_requestAccounts" });
  const id = await window.ethereum.request({ method: "eth_chainId" });
  if (parseInt(id, 16) !== 4663) {
    try { await window.ethereum.request({ method: "wallet_switchEthereumChain", params: [{ chainId: "0x1237" }] }); }
    catch (e) {
      if (e.code !== 4902) throw e;
      await window.ethereum.request({ method: "wallet_addEthereumChain", params: [{ chainId: "0x1237", chainName: "Robinhood Chain", nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: ["https://rpc.mainnet.chain.robinhood.com"], blockExplorerUrls: ["https://robinhoodchain.blockscout.com"] }] });
    }
  }
  wallet = createWalletClient({ chain, transport: custom(window.ethereum), account });
  return account.toLowerCase();
}

const usesPool = (t) => t.version === 3 || t.graduated;
function route(t) {
  if (usesPool(t)) {
    if (!t.poolKey) throw new Error("Pool details not indexed yet");
    if (t.pair !== ZERO) throw new Error("This pool isn't paired with ETH. Trade it on Pons.");
    const k = t.poolKey;
    const key = { currency0: k.currency0, currency1: k.currency1, fee: Number(k.fee), tickSpacing: Number(k.tickSpacing), hooks: k.hooks };
    const tokenIs0 = key.currency0.toLowerCase() === t.addr;
    return { kind: "pool", key, zfo: (side) => (side === "buy" ? !tokenIs0 : tokenIs0) };
  }
  return { kind: "curve", curve: t.curve };
}

async function amountIn(t, side, value, account) {
  if (side === "buy") { const v = parseEther(String(value || "0")); if (v <= 0n) throw new Error("Enter an ETH amount"); return v; }
  const p = Math.min(100, Math.max(0, Number(value) || 0));
  const bal = await pub.readContract({ address: t.addr, abi: ERC20, functionName: "balanceOf", args: [account] });
  if (bal === 0n) throw new Error(`You hold no ${t.symbol}`);
  return p >= 100 ? bal : (bal * BigInt(Math.round(p * 100))) / 10000n;
}

async function out(t, r, side, amt, account) {
  if (r.kind === "pool") {
    const { result } = await pub.simulateContract({ address: C.quoter, abi: QUOTER, functionName: "quoteExactInputSingle", args: [{ poolKey: r.key, zeroForOne: r.zfo(side), exactAmount: amt, hookData: "0x" }] });
    return result[0];
  }
  if (side === "buy") {
    const { result } = await pub.simulateContract({ account, address: r.curve, abi: CURVE, functionName: "buy", args: [amt, 0n, account], value: amt });
    return result;
  }
  try {
    const { result } = await pub.simulateContract({ account, address: r.curve, abi: CURVE, functionName: "sell", args: [amt, 0n, account] });
    return result;
  } catch {
    return BigInt(Math.floor(Number(formatEther(amt)) * t.priceEth * 0.97 * 1e18)); // before approval: estimate from the price
  }
}

const fmtTok = (x) => { const n = Number(formatUnits(x, 18)); return n >= 1e6 ? (n / 1e6).toFixed(2) + "M" : n >= 1e3 ? (n / 1e3).toFixed(1) + "K" : n.toFixed(2); };

export async function quote(t, side, value, account) {
  const r = route(t);
  const amt = await amountIn(t, side, value, account);
  const o = await out(t, r, side, amt, account);
  const min = (o * (10000n - SLIP)) / 10000n;
  const bal = await pub.getBalance({ address: account });
  return side === "buy"
    ? { text: `You get ≈ <b>${fmtTok(o)} ${t.symbol}</b><br>min ${fmtTok(min)} · wallet ${Number(formatEther(bal)).toFixed(4)} ETH` }
    : { text: `Sell ${fmtTok(amt)} ${t.symbol} for ≈ <b>${Number(formatEther(o)).toFixed(5)} ETH</b><br>min ${Number(formatEther(min)).toFixed(5)} ETH` };
}

async function sendAndWait(req) {
  const hash = await wallet.sendTransaction(req);
  const rc = await pub.waitForTransactionReceipt({ hash });
  if (rc.status !== "success") throw new Error("Transaction reverted");
  return hash;
}

export async function trade(t, side, value, account, progress) {
  if (!wallet) throw new Error("Connect a wallet first");
  const r = route(t);
  const amt = await amountIn(t, side, value, account);
  progress("Quoting…");
  const o = await out(t, r, side, amt, account);
  const min = (o * (10000n - SLIP)) / 10000n;

  if (r.kind === "curve") {
    if (side === "buy") { progress("Confirm in wallet…"); return sendAndWait({ to: r.curve, data: encodeFunctionData({ abi: CURVE, functionName: "buy", args: [amt, min, account] }), value: amt }); }
    const al = await pub.readContract({ address: t.addr, abi: ERC20, functionName: "allowance", args: [account, r.curve] });
    if (al < amt) { progress("Approve (1/2)…"); await sendAndWait({ to: t.addr, data: encodeFunctionData({ abi: ERC20, functionName: "approve", args: [r.curve, maxUint256] }) }); }
    progress("Confirm in wallet…");
    return sendAndWait({ to: r.curve, data: encodeFunctionData({ abi: CURVE, functionName: "sell", args: [amt, min, account] }) });
  }

  if (side === "sell") {
    const [a1, p2] = await Promise.all([
      pub.readContract({ address: t.addr, abi: ERC20, functionName: "allowance", args: [account, C.permit2] }),
      pub.readContract({ address: C.permit2, abi: PERMIT2, functionName: "allowance", args: [account, t.addr, C.router] }),
    ]);
    if (a1 < amt) { progress("Approve (1/3)…"); await sendAndWait({ to: t.addr, data: encodeFunctionData({ abi: ERC20, functionName: "approve", args: [C.permit2, maxUint256] }) }); }
    const now = Math.floor(Date.now() / 1000);
    if (p2[0] < amt || p2[1] <= now + 60) { progress("Approve (2/3)…"); await sendAndWait({ to: C.permit2, data: encodeFunctionData({ abi: PERMIT2, functionName: "approve", args: [t.addr, C.router, MAX160, now + 30 * 86400] }) }); }
  }
  const z = r.zfo(side);
  const cin = z ? r.key.currency0 : r.key.currency1, cout = z ? r.key.currency1 : r.key.currency0;
  const actions = encodePacked(["uint8", "uint8", "uint8"], [6, 12, 15]); // SWAP_EXACT_IN_SINGLE, SETTLE_ALL, TAKE_ALL
  const params = [
    encodeAbiParameters(SINGLE, [{ poolKey: r.key, zeroForOne: z, amountIn: amt, amountOutMinimum: min, minHopPriceX36: 0n, hookData: "0x" }]),
    encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [cin, amt]),
    encodeAbiParameters([{ type: "address" }, { type: "uint256" }], [cout, min]),
  ];
  const input = encodeAbiParameters([{ type: "bytes" }, { type: "bytes[]" }], [actions, params]);
  const data = encodeFunctionData({ abi: ROUTER, functionName: "execute", args: ["0x10", [input], BigInt(Math.floor(Date.now() / 1000) + 300)] });
  progress("Confirm in wallet…");
  return sendAndWait({ to: C.router, data, value: cin === ZERO ? amt : 0n });
}

// used by the test harness only
export const _internal = { route, out, pub, setWallet: (w) => (wallet = w) };
