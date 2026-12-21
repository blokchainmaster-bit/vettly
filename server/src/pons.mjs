// Pons contracts on Robinhood Chain (4663) and the events Vettly reads.
// v2: bonding curve, then graduation to a Uniswap v4 pool. v3 ("instant"): a Uniswap v4 pool from the first block.
import { parseAbi, parseAbiItem, keccak256, encodeAbiParameters } from "viem";

export const A = {
  v2Factory: "0x7eD598BcEf8bd9Edd8C97A195C6d13f40801EC7e",
  v2Hook: "0xE5e702641Ea86F4ae6cC3cDaeD2B886f976Be044",
  v3Factory: "0x134216dE473810945cD63d6c874e7a5c42E64ced",
  v3Hook: "0xB496109611aAFb4F4B3792fff19F7bc80e5D65Cc",
  poolManager: "0x8366a39CC670B4001A1121B8F6A443A643e40951",
  universalRouter: "0x8876789976dEcBfCbBbe364623C63652db8C0904",
  permit2: "0x000000000022D473030F116dDEE9F6B43aC78BA3",
  v4Quoter: "0xe202BB8dd524eE9C5E679e5B5809f7A373a982Ef",
  // Uniswap v3 on Robinhood Chain, for the ETH/USD price
  v3QuoterV2: "0x33e885ed0ec9bf04ecfb19341582aadcb4c8a9e7",
  weth: "0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73",
  usdg: "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168",
  dead: "0x000000000000000000000000000000000000dEaD",
};

export const EV = {
  v3Launch: parseAbiItem("event TokenLaunchedInstant(address indexed token, address indexed deployer, address indexed pairToken, uint256 launchConfigId, uint256 positionId, int24 startTick)"),
  v2Launch: parseAbiItem("event TokenLaunched(address indexed token, address indexed curve, address indexed deployer, address pairToken, uint256 launchConfigId, uint256 graduationThreshold)"),
  v2Graduated: parseAbiItem("event PoolGraduated(address indexed token, bytes32 indexed poolId, uint256 tokenId)"),
  swap: parseAbiItem("event Swap(bytes32 indexed id, address indexed sender, int128 amount0, int128 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick, uint24 fee)"),
  curveBuy: parseAbiItem("event CurveBuy(address indexed buyer, address indexed recipient, uint256 quoteIn, uint256 tokensOut, uint256 fee, uint256 tax)"),
  curveSell: parseAbiItem("event CurveSell(address indexed seller, address indexed recipient, uint256 tokensIn, uint256 quoteOut, uint256 fee, uint256 tax)"),
  transfer: parseAbiItem("event Transfer(address indexed from, address indexed to, uint256 value)"),
};

const LAUNCHED = "(address token, address curve, address deployer, address creatorFeeRecipient, address pairToken, uint256 graduationThreshold, uint24 poolFee, int24 tickSpacing, uint16 creatorTaxBps, bool buybackEnabled, uint8 phase, uint256 sweptQuote, uint256 sweptTokens, uint256 sweptAt, bool exists)";
export const ABI = {
  v3Factory: parseAbi([`function getLaunchedToken(address token) view returns (${LAUNCHED})`]),
  v2Factory: parseAbi(["function getLaunchedToken(address token) view returns ((address token, address curve, address deployer, address creatorFeeRecipient, address pairToken, uint256 graduationThreshold, uint256 initialLiquidity, uint24 poolFee, int24 tickSpacing, uint16 creatorTaxBps, bool buybackEnabled, uint8 phase, uint256 sweptQuote, uint256 sweptTokens, bool exists))"]),
  token: parseAbi([
    "function name() view returns (string)", "function symbol() view returns (string)", "function totalSupply() view returns (uint256)",
    "function getTokenInfo() view returns (address tokenDeployer, string tokenLogo, string tokenDescription, (string twitter, string telegram, string discord, string website, string farcaster) tokenSocials)",
  ]),
  curve: parseAbi(["function realQuoteReserve() view returns (uint256)", "function graduationThreshold() view returns (uint256)", "function graduated() view returns (bool)"]),
  quoterV2: parseAbi(["function quoteExactInputSingle((address tokenIn, address tokenOut, uint256 amountIn, uint24 fee, uint160 sqrtPriceLimitX96) params) returns (uint256 amountOut, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed, uint256 gasEstimate)"]),
};

const POOL_KEY = [{ type: "address" }, { type: "address" }, { type: "uint24" }, { type: "int24" }, { type: "address" }];
export function poolOf(token, pairToken, fee, tickSpacing, hook) {
  const tokenIs0 = token.toLowerCase() < pairToken.toLowerCase();
  const c0 = tokenIs0 ? token : pairToken, c1 = tokenIs0 ? pairToken : token;
  return { poolId: keccak256(encodeAbiParameters(POOL_KEY, [c0, c1, fee, tickSpacing, hook])), tokenIs0, key: { currency0: c0, currency1: c1, fee, tickSpacing, hooks: hook } };
}

// Addresses that hold tokens for the protocol, not for a person: left out of holder counts and concentration.
export const INFRA = new Set([
  A.poolManager, A.v2Hook, A.v3Hook, A.v2Factory, A.v3Factory, A.universalRouter, A.permit2, A.dead, "0x0000000000000000000000000000000000000000",
  // Pons v2 helpers: launch-and-buy router, fee escrow, buyback vault, launch locker, launch deployer, graduation executor/guard
  "0xe33E9E479dF8802cb0866d5d05258bEc4cF62948", "0xd3AFEB2a57f70eF218Aa82451c51B2fb0416Ac9e", "0x42df2a798f82289E177311362e8f5ccC45c1219c",
  "0x267444D099b10fB5Ed7c3Cc7B7c767AdcA574952", "0x3711ceA4feaDE896C913C68F01Eda97Cb06D1A42", "0xC7819B64A1dAECD7eC19856d026cb14EfBd89046",
  "0xf5695117b99B6f6401e67d4195BD653628176C6C",
].map((x) => x.toLowerCase()));
