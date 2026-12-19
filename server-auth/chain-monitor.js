const CM_KEY = "chain-monitor-v1";
const CM_MINUTE = 60000;
const CM_CYCLE_BUDGET_MS = 45000;
const CM_PROVIDER_BUDGET_MS = 6500;
const CM_WALLET_URL = "https://ccx.upbit.com/api/v1/status/network/wallet";
const CM_BITHUMB_URL = "https://api.bithumb.com/public/assetsstatus/ALL";
const CM_CHAINS = [
  { id: "ethereum", names: ["Ethereum", "ETH", "Ethereum (ERC20)", "ETH (ERC20)", "ERC20"], chainId: 1, urls: ["https://eth.drpc.org", "https://mainnet.gateway.tenderly.co"] },
  { id: "bsc", names: ["BNB Smart Chain", "BSC", "BEP20"], urls: ["https://bsc-dataseed.binance.org", "https://bsc-rpc.publicnode.com"] },
  { id: "polygon", names: ["Polygon", "POLYGON", "MATIC"], urls: ["https://polygon-bor-rpc.publicnode.com", "https://polygon.drpc.org"] },
  { id: "arbitrum", names: ["Arbitrum One", "ARBITRUM"], chainId: 42161, urls: ["https://arb1.arbitrum.io/rpc", "https://arbitrum-one-rpc.publicnode.com", "https://arbitrum.drpc.org"] },
  { id: "base", names: ["Base", "BASE"], chainId: 8453, urls: ["https://base.gateway.tenderly.co", "https://base.drpc.org"] },
  { id: "optimism", names: ["Optimism", "OP"], chainId: 10, urls: ["https://mainnet.optimism.io", "https://optimism-rpc.publicnode.com", "https://optimism.drpc.org"] },
  { id: "avalanche", names: ["Avalanche C-Chain", "AVAXC"], urls: ["https://api.avax.network/ext/bc/C/rpc", "https://avalanche-c-chain-rpc.publicnode.com"] },
  { id: "conflux-core", names: ["Conflux", "Conflux Core Space", "CFX"], core: true, urls: ["https://main.confluxrpc.com", "https://main.confluxrpc.org"] },
  { id: "conflux-espace", names: ["Conflux eSpace", "CFX eSpace", "CFXEVM"], urls: ["https://evm.confluxrpc.com", "https://evm.confluxrpc.org"] },
];
// Curated mainnet endpoints only. Runtime market data can select a registered
// chain, but cannot introduce a URL, method, or testnet into the probe workers.
const cmEvm = (id, names, chainId, urls) => ({ id, names, chainId, urls, protocol: "evm" });
const cmNative = (id, names, protocol, urls, thresholdMinutes = 5, networkId = "") => ({ id, names, protocol, urls, thresholdMinutes, networkId });
CM_CHAINS.push(
  cmEvm("0g", ["0G Chain", "0G"], 16661, ["https://evmrpc.0g.ai", "https://0g-rpc.publicnode.com"]),
  cmEvm("berachain", ["Berachain", "BERA"], 80094, ["https://rpc.berachain.com", "https://berachain-rpc.publicnode.com"]),
  cmEvm("bifrost", ["Bifrost", "BFC"], 3068, ["https://public-01.mainnet.bifrostnetwork.com/rpc", "https://public-02.mainnet.bifrostnetwork.com/rpc"]),
  cmEvm("celo", ["Celo", "Celo L2", "CELO"], 42220, ["https://forno.celo.org", "https://celo-rpc.publicnode.com"]),
  cmEvm("chiliz", ["Chiliz Chain", "CHZ"], 88888, ["https://rpc.chiliz.com", "https://chiliz-rpc.publicnode.com"]),
  cmEvm("cronos-evm", ["Cronos", "Cronos EVM"], 25, ["https://evm.cronos.org", "https://cronos-evm-rpc.publicnode.com"]),
  cmEvm("etc", ["Ethereum Classic", "ETC"], 61, ["https://etc.blockscout.com/api/eth-rpc", "https://geth-at.etc-network.info"]),
  cmEvm("ethw", ["Ethereum(PoW)", "ETHW"], 10001, ["https://mainnet.ethereumpow.org", "https://ethw.drpc.org"]),
  cmEvm("filecoin", ["Filecoin", "FIL"], 314, ["https://api.node.glif.io/rpc/v1", "https://rpc.ankr.com/filecoin"]),
  cmEvm("flare", ["Flare", "FLR"], 14, ["https://flare-api.flare.network/ext/C/rpc", "https://flare.solidifi.app/ext/C/rpc"]),
  cmEvm("hyperliquid", ["HyperEVM", "HYPE"], 999, ["https://rpc.hyperliquid.xyz/evm", "https://hyperliquid-rpc.publicnode.com"]),
  cmEvm("iotex", ["IoTeX", "IOTX"], 4689, ["https://babel-api.mainnet.iotex.io", "https://babel-api.mainnet.iotex.one"]),
  cmEvm("kaia", ["Kaia", "KAIA"], 8217, ["https://public-en.node.kaia.io", "https://kaia.blockpi.network/v1/rpc/public"]),
  cmEvm("katana", ["Katana", "KATANA", "KAT"], 747474, ["https://rpc.katana.network", "https://katana.drpc.org"]),
  cmEvm("linea", ["Linea", "LINEANET"], 59144, ["https://rpc.linea.build", "https://linea-rpc.publicnode.com"]),
  cmEvm("megaeth", ["MegaETH", "MEGAETH"], 4326, ["https://mainnet.megaeth.com/rpc", "https://megaeth.drpc.org"]),
  cmEvm("metadium", ["Metadium", "META"], 11, ["https://api.metadium.com/prod"]),
  cmEvm("metal", ["Metal L2", "METAL"], 1750, ["https://rpc.metall2.com", "https://metall2.drpc.org"]),
  cmEvm("monad", ["Monad", "MON"], 143, ["https://rpc.monad.xyz", "https://monad.drpc.org"]),
  cmEvm("pharos", ["Pharos", "PROS"], 1672, ["https://rpc.pharos.xyz"]),
  cmNative("qtum", ["Qtum", "QTUM"], "qtum", ["https://qtum.info/api/info"]),
  cmEvm("rei", ["REI Network", "REI"], 47805, ["https://rpc.rei.network"]),
  cmEvm("scroll", ["Scroll", "SCROLLNET"], 534352, ["https://rpc.scroll.io", "https://scroll-rpc.publicnode.com"]),
  cmEvm("sei-evm", ["Sei EVM"], 1329, ["https://evm-rpc.sei-apis.com", "https://sei-evm-rpc.publicnode.com"]),
  cmEvm("songbird", ["Songbird", "SGB"], 19, ["https://songbird-api.flare.network/ext/C/rpc", "https://songbird.solidifi.app/ext/C/rpc"]),
  cmEvm("somnia", ["Somnia", "SOMI"], 5031, ["https://api.infra.mainnet.somnia.network", "https://somnia-rpc.publicnode.com"]),
  cmEvm("stable", ["StableNet", "STABLENET", "Stable"], 988, ["https://rpc.stable.xyz", "https://stable-evm-rpc.publicnode.com"]),
  cmEvm("stratis", ["Stratis", "STRAX"], 105105, ["https://rpc.stratisevm.com", "https://stratis.drpc.org"]),
  cmEvm("taiko", ["Taiko", "TAIKONET"], 167000, ["https://rpc.mainnet.taiko.xyz", "https://taiko-rpc.publicnode.com"]),
  cmEvm("vana", ["Vana", "VANA"], 1480, ["https://rpc.vana.org", "https://vana.drpc.org"]),
  cmEvm("worldchain", ["World Chain", "WLDCHAIN"], 480, ["https://worldchain-mainnet.g.alchemy.com/public", "https://worldchain.drpc.org"]),
  cmEvm("plasma", ["Plasma", "XPL"], 9745, ["https://rpc.plasma.to", "https://plasma.drpc.org"]),
  cmEvm("zksync", ["ZKsync Era", "ZKSYNC"], 324, ["https://mainnet.era.zksync.io", "https://zksync.drpc.org"]),
  cmEvm("mantle", ["Mantle"], 5000, ["https://rpc.mantle.xyz", "https://mantle-rpc.publicnode.com"]),
  cmEvm("manta", ["Manta Pacific"], 169, ["https://pacific-rpc.manta.network/http", "https://manta-pacific.drpc.org"]),
  cmEvm("ronin", ["Ronin", "Ronin L2"], 2020, ["https://api.roninchain.com/rpc", "https://ronin.drpc.org"]),
  cmEvm("sonic", ["Sonic"], 146, ["https://rpc.soniclabs.com", "https://sonic-rpc.publicnode.com"]),
  cmEvm("astar", ["Astar", "Astar Network", "ASTR"], 592, ["https://evm.astar.network", "https://astar.api.onfinality.io/public"]),
  cmEvm("peaq", ["Peaq", "PEAQ"], 3338, ["https://peaq.api.onfinality.io/public", "https://peaq-rpc.publicnode.com"]),
  cmEvm("arc", ["Arc", "ARC"], 5042, ["https://rpc.mainnet.arc.io", "https://arc-rpc.publicnode.com"]),
  cmEvm("gensyn", ["Gensyn", "GENSYN"], 685689, ["https://rpc-gensyn-mainnet.t.conduit.xyz"]),
  cmNative("cosmos", ["Cosmos Hub", "Cosmos", "ATOM"], "cosmos", ["https://cosmos-rpc.publicnode.com:443/status", "https://cosmos-rpc.polkachu.com/status"]),
  cmNative("osmosis", ["Osmosis Chain", "Osmosis", "OSMO"], "cosmos", ["https://osmosis-rpc.publicnode.com:443/status", "https://osmosis-rpc.polkachu.com/status"]),
  cmNative("akash", ["Akash Network", "AKT"], "cosmos", ["https://akash-rpc.publicnode.com:443/status", "https://akash-rpc.polkachu.com/status"]),
  cmNative("babylon", ["Babylon Genesis", "Babylon", "BABY"], "cosmos", ["https://babylon-rpc.publicnode.com:443/status", "https://babylon-rpc.polkachu.com/status"]),
  cmNative("cronos-pos", ["Cronos POS", "Cronos PoS Chain", "CRO"], "cosmos", ["https://cronos-pos-rpc.publicnode.com:443/status", "https://rpc.mainnet.crypto.org/status"]),
  cmNative("injective", ["Injective", "INJ"], "cosmos", ["https://injective-rpc.publicnode.com:443/status", "https://injective-rpc.polkachu.com/status"]),
  cmNative("celestia", ["Celestia", "TIA"], "cosmos", ["https://celestia-rpc.publicnode.com:443/status", "https://celestia-rpc.polkachu.com/status"]),
  cmNative("terra", ["Terra", "LUNA2"], "cosmos", ["https://terra-rpc.publicnode.com:443/status", "https://terra-rpc.polkachu.com/status"]),
  cmNative("terra-classic", ["Terra Classic", "LUNC"], "cosmos", ["https://terra-classic-rpc.publicnode.com:443/status", "https://terraclassic-rpc-server-01.stakely.io/status"], 5, "columbus-5"),
  cmNative("kava", ["Kava", "KAVA"], "cosmos", ["https://kava-rpc.publicnode.com:443/status", "https://kava-rpc.polkachu.com/status"]),
  cmNative("sei", ["Sei", "SEI"], "cosmos", ["https://sei-rpc.publicnode.com:443/status", "https://sei-rpc.polkachu.com/status"]),
  cmNative("medibloc", ["MediBloc", "MED"], "cosmos", ["https://medibloc-rpc.publicnode.com:443/status"]),
  cmNative("xpla", ["XPLA"], "cosmos", ["https://xpla-rpc.publicnode.com:443/status", "https://dimension-rpc.xpla.dev/status"]),
  cmNative("dydx", ["dYdX Chain"], "cosmos", ["https://dydx-rpc.publicnode.com:443/status", "https://dydx-rpc.polkachu.com/status"]),
  cmNative("initia", ["Initia", "INIT"], "cosmos", ["https://initia-rpc.polkachu.com/status", "https://rpc.initia.xyz/status"]),
  cmNative("allora", ["Allora", "ALLO"], "cosmos", ["https://allora-rpc.polkachu.com/status", "https://allora-rpc.mainnet.allora.network/status"], 5, "allora-mainnet-1"),
  cmNative("mantra", ["MANTRA"], "cosmos", ["https://mantra-rpc.polkachu.com/status", "https://rpc.mantrachain.io/status"], 5, "mantra-1"),
  cmNative("shentu", ["Shentu"], "cosmos", ["https://shentu-rpc.polkachu.com/status", "https://rpc.shentu.org/status"], 5, "shentu-2.2"),
  cmNative("bitcoin", ["Bitcoin", "BTC"], "bitcoin", ["https://bitcoin-rpc.publicnode.com", { url: "https://mempool.space/api/blocks", protocol: "esplora" }], 60),
  cmNative("bsv", ["Bitcoin SV", "BSV"], "bitcoin", ["https://bsv-rpc.publicnode.com"], 60),
  cmNative("dash", ["Dash", "DASH"], "bitcoin", ["https://dash-rpc.publicnode.com"], 20),
  cmNative("litecoin", ["Litecoin", "LTC"], "height", ["https://litecoinspace.org/api/blocks/tip/height", "https://chainz.cryptoid.info/ltc/api.dws?q=getblockcount"], 20),
  cmNative("dogecoin", ["Dogecoin", "DOGE"], "blockchair", ["https://api.blockchair.com/dogecoin/stats", { url: "https://api.blockcypher.com/v1/doge/main", protocol: "doge-height" }], 10),
  cmNative("digibyte", ["DigiByte", "DGB"], "height", ["https://chainz.cryptoid.info/dgb/api.dws?q=getblockcount"]),
  cmNative("bitcoin-cash", ["Bitcoin Cash", "BCH"], "blockchair", ["https://api.blockchair.com/bitcoin-cash/stats"], 60),
  cmNative("ecash", ["eCash", "XEC"], "blockchair", ["https://api.blockchair.com/ecash/stats"], 60),
  cmNative("solana", ["Solana", "SOL"], "solana", ["https://api.mainnet.solana.com", "https://solana-rpc.publicnode.com", "https://solana.api.onfinality.io/public"]),
  cmNative("sui", ["Sui", "SUI"], "sui-graphql", ["https://graphql.mainnet.sui.io/graphql", "https://sui-mainnet.mystenlabs.com/graphql"]),
  cmNative("aptos", ["Aptos", "APT"], "aptos", ["https://fullnode.mainnet.aptoslabs.com/v1", "https://aptos-rest.publicnode.com/v1"]),
  cmNative("ton", ["The Open Network", "TON", "GRAM"], "ton", [{ url: "https://mainnet-v4.tonhubapi.com/block/latest", protocol: "ton-info" }, "https://tonapi.io/v2/blockchain/masterchain-head"]),
  cmNative("hedera", ["Hedera", "HBAR"], "hedera", ["https://mainnet.mirrornode.hedera.com/api/v1/blocks?limit=1&order=desc", "https://mainnet-public.mirrornode.hedera.com/api/v1/blocks?limit=1&order=desc"]),
  cmNative("cardano", ["Cardano", "ADA"], "cardano", ["https://api.koios.rest/api/v1/tip"]),
  cmNative("tron", ["Tron", "TRX"], "tron", ["https://api.trongrid.io/wallet/getnowblock", "https://tron-rpc.publicnode.com/wallet/getnowblock"]),
  cmNative("xrp", ["XRP Ledger", "XRP"], "xrp", ["https://s1.ripple.com:51234", "https://xrplcluster.com", "https://honeycluster.io"]),
  cmNative("stellar", ["Stellar", "Stellar Network", "XLM"], "stellar", ["https://horizon.stellar.org/ledgers?order=desc&limit=1"]),
  cmNative("near", ["NEAR Protocol", "NEAR"], "near", ["https://rpc.mainnet.fastnear.com", "https://rpc.mainnet.near.org"]),
  cmNative("tezos", ["Tezos", "XTZ"], "tezos", ["https://rpc.tzkt.io/mainnet/chains/main/blocks/head/header", "https://mainnet.api.tez.ie/chains/main/blocks/head/header"]),
  cmNative("waves", ["Waves", "WAVES"], "waves", ["https://nodes.wavesnodes.com/blocks/headers/last", "https://nodes.wavesexplorer.com/blocks/headers/last"]),
  cmNative("vechain", ["VeChain", "VET"], "vechain", ["https://mainnet.vechain.org/blocks/best", "https://node-mainnet.vechain.energy/blocks/best"]),
  cmNative("multiversx", ["MultiversX", "MultiverseX", "EGLD"], "multiversx", ["https://api.multiversx.com/blocks?shard=4294967295&size=1", "https://api.elrond.com/blocks?shard=4294967295&size=1"]),
  cmNative("ckb", ["Nervos Network", "CKB"], "ckb", ["https://mainnet.ckb.dev", "https://mainnet.ckbapp.dev"]),
  cmNative("polkadot-hub", ["AssetHub Polkadot", "Polkadot Asset Hub", "DOT"], "substrate", ["https://polkadot-asset-hub-rpc.polkadot.io", "https://asset-hub-polkadot.api.onfinality.io/public"]),
  cmNative("kusama", ["Kusama"], "substrate", ["https://kusama-rpc.publicnode.com", "https://kusama.api.onfinality.io/public"]),
  cmNative("bittensor", ["Bittensor Network", "Bittensor", "TAO"], "substrate", ["https://entrypoint-finney.opentensor.ai:443", "https://bittensor-finney.api.onfinality.io/public"]),
  cmNative("avail", ["Avail DA", "Avail"], "substrate", ["https://avail-rpc.publicnode.com", "https://mainnet-rpc.avail.so/rpc"]),
  cmNative("polymesh", ["Polymesh", "POLYX"], "substrate", ["https://mainnet-rpc.polymesh.network"]),
  cmNative("enjin", ["Enjin", "ENJ"], "substrate", ["https://rpc.matrix.blockchain.enjin.io", "https://enjin-matrix-chain.matrixed.link"]),
  cmNative("vaulta", ["Vaulta", "A"], "eos", ["https://eos.greymass.com/v1/chain/get_info", "https://eos.eosusa.io/v1/chain/get_info"]),
  cmNative("wax", ["WAX", "WAXP"], "eos", ["https://wax.greymass.com/v1/chain/get_info", "https://wax.eosusa.io/v1/chain/get_info"]),
  cmNative("xpr", ["XPR Network"], "eos", ["https://proton.greymass.com/v1/chain/get_info", "https://proton.eosusa.io/v1/chain/get_info"]),
  cmNative("hive", ["Hive", "HIVE"], "graphene", ["https://api.hive.blog", "https://api.deathwing.me"]),
  cmNative("steem", ["Steem", "STEEM"], "graphene", ["https://api.steemit.com", "https://api.justyy.com"]),
  cmNative("algorand", ["Algorand", "ALGO"], "algorand", ["https://mainnet-api.algonode.cloud/v2/status", "https://mainnet-api.4160.nodely.dev/v2/status"]),
  cmNative("arweave", ["Arweave"], "arweave", ["https://arweave.net/info", "https://arweave.dev/info"], 20),
  cmNative("iota", ["IOTA"], "iota", ["https://api.mainnet.iota.cafe", "https://iota-mainnet-endpoint.blockvision.org"]),
  cmNative("neo", ["NEO N3", "NEO"], "neo", ["https://mainnet1.neo.coz.io:443", "https://mainnet2.neo.coz.io:443"]),
  cmNative("ardor", ["Ardor", "ARDR"], "ardor", ["https://ardor.jelurida.com/nxt?requestType=getBlockchainStatus", "https://ardor2.jelurida.com/nxt?requestType=getBlockchainStatus"]),
  cmEvm("theta", ["Theta Token", "Theta Network", "THETA"], 361, ["https://eth-rpc-api.thetatoken.org/rpc"]),
  cmEvm("ontology", ["Ontology", "ONT"], 58, ["https://dappnode1.ont.io:10339", "https://dappnode2.ont.io:10339"]),
  cmEvm("robinhood", ["Robinhood Chain", "ROBINHOOD"], 4663, ["https://rpc.mainnet.chain.robinhood.com", "https://robinhood-rpc.publicnode.com"]),
  cmEvm("data", ["Data Network", "DATA"], 1514, ["https://mainnet.datarpc.io"]),
  cmNative("ark", ["Ark", "ARK"], "ark", ["https://api.ark.io/api/blocks?limit=1"]),
  { ...cmEvm("meverse", ["MEVerse"], 7518, ["https://rpc.meversemainnet.io"]), microseconds: true },
  cmEvm("mapo", ["MAPO", "MAP Protocol"], 22776, ["https://rpc.maplabs.io"]),
  cmEvm("fraxtal", ["Fraxtal"], 252, ["https://rpc.frax.com", "https://fraxtal-rpc.publicnode.com"]),
  cmEvm("merlin", ["Merlin Chain"], 4200, ["https://rpc.merlinchain.io", "https://rpc-merlin.rockx.com"]),
  cmEvm("zircuit", ["Zircuit"], 48900, ["https://mainnet.zircuit.com"]),
  cmEvm("bob", ["BOB"], 60808, ["https://rpc.gobob.xyz", "https://bob-mainnet.public.blastapi.io"]),
  cmEvm("hpp", ["HPP Mainnet"], 190415, ["https://mainnet.hpp.io"]),
  cmEvm("ritual", ["Ritual", "RITUAL"], 784, ["https://rpc.ritualfoundation.org"]),
  cmNative("hippo", ["Hippo Protocol", "HP"], "cosmos", ["https://rpc.hippo-protocol.com/status", "https://hippo-rpc.polkachu.com/status"]),
  cmNative("firmachain", ["FirmaChain", "FCT2"], "cosmos", ["https://lcd-mainnet.firmachain.dev:26657/status", "https://rpc.firmachain.chaintools.tech/status"]),
  cmNative("lumiwave", ["LumiWave Protocol", "LWP"], "cosmos", ["https://lwp-mainnet-rpc.lumiwavelab.com/status"]),
  cmNative("verona", ["Verona", "VERONA"], "cosmos", ["https://xion-mainnet-rpc.itrocket.net/status", "https://xion-rpc.polkachu.com/status"]),
  cmNative("pocket", ["Pocket Network", "POKT"], "cosmos", ["https://sauron-rpc.infra.pocket.network/status"]),
  cmNative("starknet", ["Starknet", "STRK"], "starknet", ["https://starknet-rpc.publicnode.com",
    { url: "https://starknet.api.onfinality.io/public", protocol: "starknet-height" }]),
  cmNative("stacks", ["Stacks", "STX"], "stacks", ["https://api.hiro.so/extended/v1/block?limit=1", "https://api.mainnet.hiro.so/extended/v1/block?limit=1"]),
  cmNative("aelf", ["AELF", "ELF"], "aelf", ["https://aelf-public-node.aelf.io/api/blockChain/chainStatus", "https://explorer.aelf.io/api/blockChain/chainStatus"]),
  cmNative("iost", ["IOST"], "iost", ["https://api.iost.io/getChainInfo", "https://api.iost.in/getChainInfo"]),
  cmNative("mina", ["Mina", "MINA"], "mina", ["https://api.minascan.io/node/mainnet/v1/graphql", "https://proxy.mainnet.minaexplorer.com/graphql"], 20),
  cmNative("casper", ["Casper", "CSPR"], "casper", ["https://node.mainnet.casper.network/rpc", "https://rpc.mainnet.casperlabs.io/rpc"]),
  cmNative("sia", ["Siacoin", "Sia", "SC"], "sia", ["https://api.siascan.com/consensus/state"], 60),
  cmNative("luniverse", ["Luniverse", "LUNI"], "luniverse", ["https://api.luniverse.io/scan/v1.0/chains/0/blocks?limit=1"]),
  cmNative("quarkchain", ["QuarkChain", "QKC"], "quarkchain-root", ["https://mainnet.quarkchain.io/getFullStats"], 10),
  { ...cmNative("paycoin", ["Paycoin", "PCI"], "paycoin", ["https://scan.payprotocol.io/blockheight"]), transactionDriven: true },
);
const cmName = value => String(value || "").toLowerCase().replace(/[\s_-]/g, "");
const CM_CHAIN_ALIASES = new Map(CM_CHAINS.flatMap(chain => chain.names.map(name => [cmName(name), chain])));
const cmSymbol = value => typeof value === "string" && /^[A-Z0-9]{1,40}$/.test(value);
const cmLabel = value => typeof value === "string" && value.trim().length > 0 && value.length <= 100 && !/[\x00-\x1f]/.test(value);
const cmFresh = (at, now, age = 3 * CM_MINUTE) => Number.isFinite(at) && at > 0 && at <= now + 10000 && now - at < age;
const cmChain = (name, net) => CM_CHAIN_ALIASES.get(cmName(name)) || CM_CHAIN_ALIASES.get(cmName(net));
const cmUnregisteredChain = (name, net) => ["internetcomputerprotocol", "internetcomputer", "icp"].includes(cmName(name)) || net === "ICP" ? "unmonitored:icp"
  : cmName(name) === "canton" || net === "CC" ? "unmonitored:canton" : "";
const cmThreshold = net => ({ BTC: 60, BCH: 60, BSV: 60, XEC: 60, BTG: 60, LTC: 20, DOGE: 10, DASH: 20, ZEC: 15, DCR: 30, RVN: 15 })[net] * CM_MINUTE || 5 * CM_MINUTE;

export async function readChainMonitor(storage) {
  return storage.transaction(async tx => {
    const meta = await tx.get(CM_KEY);
    if (!Number.isInteger(meta?.parts) || meta.parts < 1 || meta.parts > 150) return null;
    const chunks = [];
    for (let i = 0; i < meta.parts; i++) {
      const part = await tx.get(`${CM_KEY}:${i}`);
      if (typeof part !== "string") return null;
      chunks.push(part);
    }
    try { return JSON.parse(chunks.join("")); } catch { return null; }
  });
}

async function cmWrite(storage, value) {
  const text = JSON.stringify(value);
  if (text.length > 3000000) throw new Error("monitor_storage_limit");
  // Reduce rows written each minute while keeping legacy string chunks readable.
  const chunks = [], encoder = new TextEncoder();
  for (let start = 0; start < text.length;) {
    let chunk = text.slice(start, start + 60000);
    if (encoder.encode(JSON.stringify(chunk)).length > 120000) chunk = chunk.slice(0, 30000);
    if (/[\uD800-\uDBFF]$/.test(chunk)) chunk = chunk.slice(0, -1);
    chunks.push(chunk);
    start += chunk.length;
  }
  await storage.transaction(async tx => {
    const old = await tx.get(CM_KEY);
    const parts = chunks.length;
    for (let i = 0; i < parts; i++) await tx.put(`${CM_KEY}:${i}`, chunks[i]);
    for (let i = parts; i < (old?.parts || 0); i++) await tx.delete(`${CM_KEY}:${i}`);
    await tx.put(CM_KEY, { parts });
  });
}

// Endpoints are fixed in this module; user input never selects an RPC or fetch URL.
async function cmJson(fetcher, url, rpc = null, plain = false, deadlineAt = Infinity) {
  const remaining = deadlineAt - Date.now();
  if (remaining <= 0) throw new Error("monitor_probe_timeout");
  const controller = new AbortController(), timer = setTimeout(() => controller.abort(), Math.min(CM_PROVIDER_BUDGET_MS, remaining));
  try {
    const response = await fetcher(url, { signal: controller.signal, redirect: "manual",
      headers: { Accept: "application/json", ...(rpc ? { "Content-Type": "application/json" } : {}) },
      ...(rpc ? { method: "POST", body: JSON.stringify(plain ? rpc : { jsonrpc: "2.0", id: 1, ...rpc }) } : {}),
      cf: { cacheTtl: 0, cacheEverything: false } });
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      const error = new Error(`monitor_upstream_error:${response.status}`);
      const retry = response.headers.get("Retry-After");
      error.retryMs = retry && /^\d+$/.test(retry) ? Number(retry) * 1000 : Math.max(0, Date.parse(retry || "") - Date.now()) || 0;
      throw error;
    }
    const reader = response.body.getReader(), chunks = [];
    let bytes = 0;
    try {
      for (;;) {
        const part = await reader.read();
        if (part.done) break;
        bytes += part.value.byteLength;
        if (bytes > 2 * 1024 * 1024) throw new Error("monitor_response_limit");
        chunks.push(part.value);
      }
    } finally { await reader.cancel().catch(() => {}); }
    const buffer = new Uint8Array(bytes); let offset = 0;
    for (const chunk of chunks) { buffer.set(chunk, offset); offset += chunk.length; }
    return JSON.parse(new TextDecoder().decode(buffer));
  } catch (error) {
    if (controller.signal.aborted) throw new Error("monitor_probe_timeout");
    throw error;
  } finally { clearTimeout(timer); }
}

async function cmPool(items, callback, count = 4) {
  let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(count, items.length) }, async () => {
    while (cursor < items.length) { const item = items[cursor++]; await callback(item); }
  }));
}

export function normalizeMonitorWallets(payload, now) {
  if (!Array.isArray(payload) || !payload.length || payload.length > 5000) throw new Error("invalid_wallet_feed");
  const result = [], seen = new Set();
  for (const item of payload) {
    if (!cmSymbol(item?.currency) || !/^[A-Z0-9_]{1,40}$/.test(item.net_type || "") || !cmLabel(item.network_name)
      || !["working", "deposit_only", "withdraw_only", "paused", "unsupported"].includes(item.wallet_state)) continue;
    const key = `${item.currency}:${item.net_type}`;
    if (seen.has(key)) throw new Error("duplicate_wallet_identity");
    seen.add(key);
    const at = Date.parse(item.block_updated_at);
    const height = Number(item.block_height);
    result.push({ symbol: item.currency, net: item.net_type, name: item.network_name, wallet: item.wallet_state,
      block: ["normal", "delayed", "inactive"].includes(item.block_state) ? item.block_state : "unknown",
      height: Number.isSafeInteger(height) && height > 0 ? height : null,
      blockAt: at > 0 && at <= now + 10000 ? at : null });
  }
  if (!result.length) throw new Error("empty_wallet_feed");
  return result;
}

function cmMarkets(payload) {
  if (!Array.isArray(payload) || !payload.length || payload.length > 5000) throw new Error("invalid_market_catalog");
  const rows = payload.filter(row => /^KRW-[A-Z0-9]{1,40}$/.test(row?.market || ""));
  if (!rows.length) throw new Error("empty_krw_market_catalog");
  return [...new Map(rows.map(row => [row.market, row])).values()].map(row => ({ symbol: row.market.slice(4), name: cmLabel(row.korean_name) ? row.korean_name : row.market.slice(4),
    englishName: cmLabel(row.english_name) ? row.english_name : "" }));
}

function cmTransition(previous, proposed, now, immediate = false) {
  const old = previous || {};
  const candidateCount = old.candidate === proposed ? (old.candidateCount || 0) + 1 : 1;
  const state = immediate || proposed === "unknown" || proposed === "source_error" || candidateCount >= 2 ? proposed : old.state || "checking";
  return { ...old, state, candidate: proposed, candidateCount: Math.min(2, candidateCount),
    lastKnownState: ["unknown", "source_error", "checking", "progress_idle", "backup_monitor"].includes(state) ? old.lastKnownState || "unknown" : state,
    since: state === old.state ? old.since || now : now };
}

const cmUtc = value => Date.parse(typeof value === "string" && !/(Z|[+-]\d\d:\d\d)$/.test(value) ? value + "Z" : value);

export function parseMonitorHead(protocol, payload) {
  if (payload?.error || payload?.errors?.length) throw new Error("rpc_error");
  if (protocol === "luniverse") {
    if (payload?.result !== true) throw new Error("luniverse_api_error");
    const block = payload.data?.blocks?.items?.[0];
    return { height: Number(block?.number), at: Number(block?.timestamp) * 1000 };
  }
  const row = payload?.result ?? payload;
  switch (protocol) {
    case "evm": return { height: Number(row?.number), at: Number(row?.timestamp) * 1000 };
    case "conflux": return { height: Number(row?.epochNumber), at: Number(row?.timestamp) * 1000 };
    case "cosmos": {
      if (row?.sync_info?.catching_up !== false || !row?.node_info?.network || /testnet|devnet/i.test(row.node_info.network)) throw new Error("unsynced_or_wrong_network");
      return { height: Number(row.sync_info.latest_block_height), at: cmUtc(row.sync_info.latest_block_time) };
    }
    case "substrate": return { height: Number(row?.number), at: null };
    case "bitcoin": {
      if (row?.chain !== "main" || row?.initialblockdownload === true) throw new Error("wrong_bitcoin_network");
      return { height: Number(row.blocks), at: row.time ? Number(row.time) * 1000 : null };
    }
    case "esplora": return { height: Number(row?.[0]?.height), at: Number(row?.[0]?.timestamp) * 1000 };
    case "height": return { height: Number(row), at: null };
    case "blockchair": return { height: row?.data?.best_block_height != null ? Number(row.data.best_block_height) : Number(row?.data?.blocks) - 1, at: cmUtc(row?.data?.best_block_time) };
    case "doge-height": {
      if (row?.name !== "DOGE.main") throw new Error("wrong_dogecoin_network");
      return { height: Number(row.height), at: null };
    }
    case "solana": return { height: Number(row?.absoluteSlot), at: null };
    case "sui-graphql": return { height: Number(payload?.data?.checkpoint?.sequenceNumber), at: cmUtc(payload?.data?.checkpoint?.timestamp) };
    case "sui-checkpoint": case "iota-checkpoint": return { height: Number(row?.sequenceNumber), at: Number(row?.timestampMs) };
    case "aptos": {
      if (Number(row?.chain_id) !== 1) throw new Error("wrong_aptos_network");
      return { height: Number(row.block_height), at: Number(row.ledger_timestamp) / 1000 };
    }
    case "ton": {
      if (Number(row?.workchain_id) !== -1 || Number(row?.global_id) !== -239) throw new Error("wrong_ton_network");
      return { height: Number(row.seqno), at: Number(row.gen_utime) * 1000 };
    }
    case "ton-info": {
      if (row?.last?.workchain != null && Number(row.last.workchain) !== -1) throw new Error("not_ton_masterchain");
      return { height: Number(row?.last?.seqno), at: null };
    }
    case "hedera": return { height: Number(row?.blocks?.[0]?.number), at: Number(row?.blocks?.[0]?.timestamp?.to) * 1000 };
    case "cardano": return { height: Number(row?.[0]?.block_height ?? row?.[0]?.block_no), at: Number(row?.[0]?.block_time) * 1000 };
    case "tron": return { height: Number(row?.block_header?.raw_data?.number), at: Number(row?.block_header?.raw_data?.timestamp) };
    case "xrp": {
      if (row?.validated !== true) throw new Error("unvalidated_xrp_ledger");
      return { height: Number(row.ledger?.ledger_index ?? row.ledger_index), at: (Number(row.ledger?.close_time) + 946684800) * 1000 };
    }
    case "stellar": return { height: Number(row?._embedded?.records?.[0]?.sequence), at: cmUtc(row?._embedded?.records?.[0]?.closed_at) };
    case "near": return { height: Number(row?.header?.height), at: Number(row?.header?.timestamp_nanosec ?? row?.header?.timestamp) / 1000000 };
    case "tezos": return { height: Number(row?.level), at: cmUtc(row?.timestamp) };
    case "waves": return { height: Number(row?.height), at: Number(row?.timestamp) };
    case "vechain": return { height: Number(row?.number), at: Number(row?.timestamp) * 1000 };
    case "multiversx": {
      if (Number(row?.[0]?.shard) !== 4294967295) throw new Error("not_metachain");
      return { height: Number(row[0].nonce), at: Number(row[0].timestamp) * 1000 };
    }
    case "ckb": return { height: Number(row?.number), at: Number(row?.timestamp) };
    case "eos": return { height: Number(row?.head_block_num), at: cmUtc(row?.head_block_time) };
    case "graphene": return { height: Number(row?.head_block_number), at: cmUtc(row?.time) };
    case "algorand": return { height: Number(row?.["last-round"]), at: null };
    case "arweave": {
      if (row?.network !== "arweave.N.1") throw new Error("wrong_arweave_network");
      return { height: Number(row.height), at: null };
    }
    case "neo": return { height: Number(row), at: null };
    case "ardor": {
      if (row?.isTestnet !== false || row?.isDownloading === true) throw new Error("wrong_ardor_network");
      return { height: Number(row.numberOfBlocks) - 1, at: null };
    }
    case "starknet": return { height: Number(row?.block_number), at: Number(row?.timestamp) * 1000 };
    case "starknet-height": return { height: Number(row?.block_number), at: null };
    case "stacks": return { height: Number(row?.results?.[0]?.height), at: row?.results?.[0]?.block_time ? Number(row.results[0].block_time) * 1000 : null };
    case "aelf": {
      if ((row?.chainId || row?.ChainId) !== "AELF") throw new Error("wrong_aelf_network");
      return { height: Number(row.bestChainHeight ?? row.BestChainHeight), at: null };
    }
    case "iost": {
      if (!/mainnet/i.test(row?.net_name || "") || /test|debug/i.test(row.net_name)) throw new Error("wrong_iost_network");
      return { height: Number(row.head_block), at: null };
    }
    case "mina": {
      const state = payload?.data?.bestChain?.[0]?.protocolState;
      return { height: Number(state?.consensusState?.blockHeight), at: Number(state?.blockchainState?.date) };
    }
    case "casper": {
      const block = row?.block_with_signatures?.block || row?.block;
      const header = block?.header || block?.Version2?.header || block?.Version1?.header;
      return { height: Number(header?.height), at: cmUtc(header?.timestamp) };
    }
    case "qtum": return { height: Number(row?.height), at: Number(row?.blockTime) * 1000 };
    case "sia": return { height: Number(row?.index?.height), at: cmUtc(row?.prevTimestamps?.[0]) };
    case "ark": {
      const block = Array.isArray(row?.data) ? row.data[0] : row?.data;
      return { height: Number(block?.height), at: Number(block?.timestamp?.unix) * 1000 };
    }
    case "quarkchain-root": {
      if (Number(row?.networkId) !== 1) throw new Error("wrong_quarkchain_network");
      if (row?.syncing !== false) throw new Error("unsynced_quarkchain_node");
      return { height: Number(row.rootHeight), at: Number(row.rootTimestamp) * 1000 };
    }
    case "paycoin": return { height: Number(row?.block_height) - 1, at: null };
    default: throw new Error("unsupported_monitor_protocol");
  }
}

async function cmHead(chain, endpoint, previous, fetcher, now, deadlineAt, onValidated = () => {}) {
  const descriptor = typeof endpoint === "string" ? { url: endpoint } : endpoint;
  const url = descriptor.url, protocol = descriptor.protocol || (chain.core ? "conflux" : chain.protocol || "evm");
  const rpc = (method, params = []) => cmJson(fetcher, url, { method, params }, false, deadlineAt);
  let payload, validatedAt = previous?.validatedAt || 0;
  if (protocol === "evm" && chain.chainId && !cmFresh(validatedAt, now, 86400000)) {
    const identity = await rpc("eth_chainId");
    if (Number(identity.result) !== chain.chainId) throw new Error("wrong_evm_chain");
    validatedAt = now;
  }
  if (protocol.startsWith("starknet") && !cmFresh(validatedAt, now, 86400000)) {
    const identity = await rpc("starknet_chainId");
    if (identity.result !== "0x534e5f4d41494e") throw new Error("wrong_starknet_network");
    validatedAt = now;
  }
  if (protocol === "solana" && !cmFresh(validatedAt, now, 86400000)) {
    const identity = await rpc("getGenesisHash");
    if (identity.result !== "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d") throw new Error("wrong_solana_network");
    validatedAt = now;
  }
  onValidated(validatedAt);
  const requests = {
    evm: ["eth_getBlockByNumber", ["latest", false]], conflux: ["cfx_getBlockByEpochNumber", ["latest_state", false]],
    substrate: ["chain_getHeader", []], bitcoin: ["getblockchaininfo", []], solana: ["getEpochInfo", [{ commitment: "finalized" }]],
    xrp: ["ledger", [{ ledger_index: "validated", transactions: false, expand: false }]], near: ["block", { finality: "final" }],
    ckb: ["get_tip_header", []], graphene: ["condenser_api.get_dynamic_global_properties", []], neo: ["getblockcount", []],
    starknet: ["starknet_getBlockWithTxHashes", { block_id: "latest" }], "starknet-height": ["starknet_blockHashAndNumber", []],
    casper: ["chain_get_block", {}],
  };
  if (requests[protocol]) payload = await rpc(...requests[protocol]);
  else if (protocol === "sui-graphql") payload = await cmJson(fetcher, url, { query: "{ checkpoint { sequenceNumber timestamp } }" }, true, deadlineAt);
  else if (protocol === "mina") payload = await cmJson(fetcher, url, { query: "{ bestChain(maxLength: 1) { protocolState { consensusState { blockHeight } blockchainState { date } } } }" }, true, deadlineAt);
  else if (protocol === "tron" || protocol === "eos") payload = await cmJson(fetcher, url, {}, true, deadlineAt);
  else if (protocol === "iota") {
    const tip = await rpc("iota_getLatestCheckpointSequenceNumber");
    if (!/^\d{1,18}$/.test(String(tip?.result))) throw new Error("invalid_checkpoint_number");
    return { ...parseMonitorHead("iota-checkpoint", await rpc("iota_getCheckpoint", [tip.result])), validatedAt };
  } else payload = await cmJson(fetcher, url, null, false, deadlineAt);
  if (protocol === "cosmos" && chain.networkId && (payload?.result ?? payload)?.node_info?.network !== chain.networkId) throw new Error("wrong_cosmos_network");
  const head = parseMonitorHead(protocol, payload);
  if (chain.microseconds && protocol === "evm") head.at /= 1000000;
  if (protocol === "solana") {
    try { const time = await rpc("getBlockTime", [head.height]); if (Number(time.result) > 0) head.at = Number(time.result) * 1000; } catch { /* Height progression remains independently observable. */ }
  }
  return { ...head, validatedAt };
}

function cmDeferredProbe(previous, now, reason = "budget") {
  return { ...previous, proposed: "source_error", samples: 0, checkedAt: now,
    deferredSince: previous?.deferredSince || now, deferredReason: reason };
}

async function cmProbe(chain, fetcher, now, previous = {}, cycleDeadline = Infinity) {
  if (Date.now() >= cycleDeadline) return cmDeferredProbe(previous, now);
  // Multi-step lookups must share a single timeout instead of renewing it for every RPC call.
  const deadlineAt = Math.min(cycleDeadline, Date.now() + CM_PROVIDER_BUDGET_MS);
  const threshold = (chain.thresholdMinutes || 5) * CM_MINUTE;
  const providers = await Promise.all(chain.urls.map(async endpoint => {
    const url = typeof endpoint === "string" ? endpoint : endpoint.url;
    const old = previous.providers?.find(provider => provider.url === url) || {};
    if (old.status === "error" && old.nextRetryAt > now && old.nextRetryAt <= now + 3600000)
      return { ...old, coolingDown: true };
    let validatedAt = old.validatedAt || 0;
    try {
      const head = await cmHead(chain, endpoint, old, fetcher, now, deadlineAt, at => { validatedAt = at; });
      if (!Number.isSafeInteger(head.height) || head.height <= 0 || head.at !== null
        && (!Number.isFinite(head.at) || head.at <= 0 || head.at > Math.max(now, Date.now()) + 10000)) throw new Error("invalid_head");
      const regressed = old.height > head.height;
      const advanced = old.height > 0 && head.height > old.height;
      const observedSince = old.observedSince > 0 && old.observedSince <= now ? old.observedSince : now;
      const progressAt = advanced ? now : old.progressAt || null;
      const idleSince = progressAt || observedSince;
      // Learn cadence from actual height advances; failures and sparse chains cannot establish an early halt warning.
      const previousHeadAt = old.headCheckedAt || old.checkedAt || now;
      const elapsed = head.at && old.at && head.at > old.at ? head.at - old.at : now - previousHeadAt;
      const cadence = advanced && elapsed > 0 && now - previousHeadAt <= 180000 ? elapsed / (head.height - old.height) : null;
      const cadences = (Array.isArray(old.cadences) ? old.cadences : []).filter(value => Number.isFinite(value) && value > 0).slice(-6);
      if (cadence > 0) { cadences.push(cadence); if (cadences.length > 6) cadences.shift(); }
      const cadenceMs = Math.max(0, ...cadences), cadenceSamples = Math.min(3, cadences.length);
      const earlyThresholdMs = !chain.transactionDriven && threshold <= 5 * CM_MINUTE && cadenceSamples >= 3 && cadenceMs > 0 && cadenceMs <= 30000
        ? Math.max(90000, cadenceMs * 10) : 0;
      const earlyDelayed = !regressed && earlyThresholdMs > 0 && now - idleSince >= earlyThresholdMs;
      const status = regressed ? "error" : head.at !== null ? now - head.at > threshold ? "stale" : "fresh"
        : now - idleSince > threshold ? "stale" : progressAt ? "fresh" : "checking";
      return { url, height: head.height, at: head.at, progressAt, observedSince, checkedAt: now, validatedAt: head.validatedAt,
        headCheckedAt: now, cadences, cadenceMs, cadenceSamples, earlyThresholdMs, earlyDelayed, status, error: regressed ? "height_regression" : "" };
    } catch (error) {
      const failures = Math.min(10, (Number(old.failures) || 0) + 1);
      const permanent = /monitor_upstream_error:(?:401|403|404|410|530)$/.test(error?.message || "");
      const delay = Math.min(3600000, Math.max(Number(error.retryMs) || 0,
        permanent ? 900000 : Math.min(300000, 60000 * 2 ** (failures - 1))));
      return { ...old, url, status: "error", error: String(error?.message || "rpc_unavailable").slice(0, 80),
        checkedAt: now, failures, nextRetryAt: now + delay, coolingDown: false, validatedAt };
    }
  }));
  const good = providers.filter(row => row.status !== "error"), fresh = good.filter(row => row.status === "fresh");
  const stale = good.filter(row => row.status === "stale"), newest = [...good].sort((a, b) => (b.at || b.progressAt || 0) - (a.at || a.progressAt || 0))[0];
  if (!good.length && deadlineAt === cycleDeadline && providers.some(row => row.error === "monitor_probe_timeout"))
    return { ...cmDeferredProbe(previous, now), providers };
  const earlyWarning = good.length >= 2 && good.every(row => row.earlyDelayed) && !stale.length;
  return { providers, samples: good.length, checkedAt: now, blockAt: newest?.at || null, progressAt: newest?.progressAt || null,
    height: newest?.height || null, proposed: earlyWarning ? "early_warning" : fresh.length ? stale.length ? "source_error" : "normal"
      : stale.length && chain.transactionDriven ? "progress_idle"
        : stale.length >= 2 ? "halt_suspected" : stale.length === 1 ? "rpc_delayed" : good.length ? "checking" : "source_error" };
}

export function monitorChainRegistry() { return CM_CHAINS.map(chain => ({ id: chain.id, names: [...chain.names], providers: chain.urls.length,
  haltAlertMinutes: Math.max(10, chain.thresholdMinutes || 5), protocol: chain.protocol || (chain.core ? "conflux" : "evm") })); }

export async function probeChainMonitorBatch(ids, previous = {}, fetcher = fetch, now = Date.now(), deadlineAt = Infinity) {
  if (!Array.isArray(ids) || !ids.length || ids.length > 6 || new Set(ids).size !== ids.length
    || ids.some(id => !CM_CHAINS.some(chain => chain.id === id))) throw new Error("invalid_probe_batch");
  const result = {};
  await cmPool(ids, async id => { result[id] = await cmProbe(CM_CHAINS.find(chain => chain.id === id), fetcher, now, previous[id], deadlineAt); }, 2);
  return result;
}

export async function collectChainMonitor(storage, readMarket, fetcher = fetch, now = Date.now(), dispatchProbes = null, clock = Date.now) {
  const startedAt = clock(), deadlineAt = startedAt + CM_CYCLE_BUDGET_MS;
  const old = await readChainMonitor(storage);
  if (old && now - old.checkedAt < 50000) return old;
  const previousCheckedAt = old?.checkedAt || 0;
  const readJson = url => cmJson(fetcher, url, null, false, deadlineAt);
  const value = old || { version: 1, catalogs: {}, wallets: [], walletAt: 0, bithumb: {}, bithumbAt: 0, networks: {}, chains: {}, events: [], previousWallets: {} };
  const previousChains = structuredClone(value.chains);
  const errors = [];
  await Promise.all([cmPool(["upbit", "bithumb"], async exchange => {
    const previous = value.catalogs[exchange];
    if (cmFresh(previous?.at, now, 5 * CM_MINUTE)) return;
    try {
      const rows = cmMarkets(await readJson(`https://api.${exchange}.com/v1/market/all`));
      if (previous?.rows.length >= 50 && rows.length < previous.rows.length * 0.7) throw new Error("catalog_drop");
      value.catalogs[exchange] = { at: now, rows };
    } catch { errors.push(`${exchange}_catalog`); }
  }), cmPool(["upbit", "bithumb"], async exchange => {
    try {
      if (exchange === "upbit") {
        const wallets = normalizeMonitorWallets(await readJson(CM_WALLET_URL), now);
        if (value.wallets.length >= 50 && wallets.length < value.wallets.length * 0.7) throw new Error("wallet_drop");
        value.wallets = wallets; value.walletAt = now;
      } else {
        const data = await readJson(CM_BITHUMB_URL);
        if (data?.status !== "0000" || !data.data || typeof data.data !== "object") throw new Error("invalid_bithumb_status");
        const entries = Object.entries(data.data).filter(([symbol, row]) => cmSymbol(symbol)
          && [0, 1, "0", "1"].includes(row.deposit_status) && [0, 1, "0", "1"].includes(row.withdrawal_status));
        if (!entries.length || Object.keys(value.bithumb).length >= 50 && entries.length < Object.keys(value.bithumb).length * 0.7) throw new Error("empty_bithumb_status");
        value.bithumb = Object.fromEntries(entries.map(([symbol, row]) => [symbol, { deposit: Number(row.deposit_status) === 1, withdraw: Number(row.withdrawal_status) === 1 }]));
        value.bithumbAt = now;
      }
    } catch { errors.push(`${exchange}_status`); }
  })]);
  // Read the site's verified coin-type/network catalog only when it needs renewing.
  if (!cmFresh(value.seedAt, now, 5 * CM_MINUTE)) {
    try {
      const market = await readMarket();
      const listed = new Map((value.catalogs.bithumb?.rows || []).map(row => [row.symbol, row]));
      for (const row of market?.boards?.bithumb || []) {
        const current = listed.get(row.symbol);
        if (!current || cmName(current.englishName) !== cmName(row.englishName) || !/^C\d{4,8}$/.test(row.coinType || "")) continue;
        const seed = market.bithumbAudit?.assets?.[row.symbol];
        const previous = value.networks[row.symbol];
        if (previous?.coinType === row.coinType) {
          const checkedAt = Number(seed?.networksCheckedAt) * 1000;
          if (seed?.coinType === row.coinType && seed.englishName === row.englishName && !seed.networksError
            && Array.isArray(seed.networks) && seed.networks.length > 0 && cmFresh(checkedAt, now, 60 * CM_MINUTE)
            && checkedAt > (previous.at || 0)) {
            Object.assign(previous, { networks: seed.networks, at: checkedAt, error: false });
          }
          continue;
        }
        value.networks[row.symbol] = { coinType: row.coinType, at: 0, networks: [],
          ...(seed?.coinType === row.coinType && seed.englishName === row.englishName && !seed.networksError
            && Array.isArray(seed.networks) ? { networks: seed.networks, at: Number(seed.networksCheckedAt) * 1000 } : {}) };
      }
      value.seedAt = now;
    } catch { errors.push("bithumb_network_catalog"); }
  }
  const activeBithumb = new Set((value.catalogs.bithumb?.rows || []).map(row => row.symbol));
  for (const symbol of Object.keys(value.networks)) if (!activeBithumb.has(symbol)) delete value.networks[symbol];
  const due = Object.entries(value.networks).filter(([, item]) => !cmFresh(item.attemptAt || item.at, now, 60 * CM_MINUTE))
    .sort((a, b) => (a[1].attemptAt || a[1].at || 0) - (b[1].attemptAt || b[1].at || 0)).slice(0, 8);
  await cmPool(due, async ([symbol, item]) => {
    item.attemptAt = now;
    try {
      const result = await readJson(`https://gw.bithumb.com/exchange/v1/coin-inout/info/${item.coinType}`);
      if (result?.status !== 200 || result.data?.coinType !== item.coinType || result.data?.coinSymbol !== symbol
        || !Array.isArray(result.data.networkInfoList) || !result.data.networkInfoList.length || result.data.networkInfoList.length > 40) throw new Error("network_identity");
      const networks = result.data.networkInfoList.map(row => {
        if (!/^N\d{4,8}$/.test(row.networkKey || "") || !cmLabel(row.networkName)
          || typeof row.isDepositAvailable !== "boolean" || typeof row.isWithdrawAvailable !== "boolean") throw new Error("network_shape");
        return { key: row.networkKey, name: row.networkName, deposit: row.isDepositAvailable, withdraw: row.isWithdrawAvailable };
      });
      Object.assign(item, { networks, at: now, error: false });
    } catch { item.error = true; item.attemptAt = now - 55 * CM_MINUTE; }
  });
  value.errors = errors; value.checkedAt = now;
  const observations = new Map();
  for (const row of value.wallets) {
    const id = cmChain(row.name, row.net)?.id || cmUnregisteredChain(row.name, row.net) || `upbit:${row.net}`;
    const current = observations.get(id);
    if (!current || (row.blockAt || 0) > (current.blockAt || 0)) observations.set(id, row);
  }
  for (const [id, row] of observations) {
    const previous = previousChains[id];
    const proposed = errors.includes("upbit_status") || !cmFresh(value.walletAt, now) ? "source_error"
      : !row.blockAt || !row.height || row.block === "unknown" ? "unknown"
      : row.block !== "normal" || now - row.blockAt > cmThreshold(row.net) ? "node_delayed" : "normal";
    value.chains[id] = { ...cmTransition(previous, proposed, now), blockAt: row.blockAt, height: row.height,
      checkedAt: errors.includes("upbit_status") ? previous?.checkedAt || 0 : now, source: "upbit", samples: 1 };
  }
  const watched = new Set(chainMonitorRows(value, now).map(row => row.chain));
  value.probes ||= {};
  const deferredOrder = id => value.probes[id]?.deferredSince || Number.MAX_SAFE_INTEGER;
  const urgent = id => ["early_warning", "halt_suspected"].includes(value.probes[id]?.proposed);
  const relevant = CM_CHAINS.filter(chain => watched.has(chain.id))
    .sort((a, b) => deferredOrder(a.id) - deferredOrder(b.id) || Number(urgent(b.id)) - Number(urgent(a.id)));
  const batches = [];
  for (let index = 0; index < relevant.length; index += 6) batches.push(relevant.slice(index, index + 6).map(chain => chain.id));
  await cmPool(batches, async ids => {
    if (clock() >= deadlineAt) {
      for (const id of ids) value.probes[id] = cmDeferredProbe(value.probes[id], now);
      return;
    }
    try {
      const previous = Object.fromEntries(ids.map(id => [id, value.probes[id] || {}]));
      const results = dispatchProbes ? await dispatchProbes(ids, previous, now, deadlineAt) : await probeChainMonitorBatch(ids, previous, fetcher, now, deadlineAt);
      for (const id of ids) {
        const result = results?.[id];
        value.probes[id] = result?.checkedAt === now ? result : clock() >= deadlineAt ? cmDeferredProbe(previous[id], now)
          : { ...cmDeferredProbe(previous[id], now, "dispatch"), batchError: "probe_result_invalid" };
      }
    } catch (error) {
      const code = /^chain_probe_(?:http_\d{3}|subrequest_limit|depth_limit|dispatch_failed)$/.test(error?.message || "")
        ? error.message : "probe_dispatch_failed";
      for (const id of ids) value.probes[id] = clock() >= deadlineAt ? cmDeferredProbe(value.probes[id], now)
        : { ...cmDeferredProbe(value.probes[id], now, "dispatch"), batchError: code };
    }
  }, 4);
  for (const chain of relevant) {
    const probe = value.probes[chain.id];
    if (!cmFresh(probe?.checkedAt, now)) continue;
    const previous = previousChains[chain.id];
    const backup = observations.get(chain.id);
    if (probe.proposed === "source_error" && !probe.samples && backup?.height && backup.blockAt && backup.block !== "unknown"
      && !errors.includes("upbit_status") && cmFresh(value.walletAt, now)) {
      const proposed = backup.block !== "normal" || now - backup.blockAt > Math.max(cmThreshold(backup.net), (chain.thresholdMinutes || 5) * CM_MINUTE)
        ? "node_delayed" : "backup_monitor";
      value.chains[chain.id] = { ...cmTransition(previous, proposed, now), source: "upbit_backup", samples: 0,
        blockAt: backup.blockAt, height: backup.height, checkedAt: value.walletAt, directFailure: true };
      continue;
    }
    value.chains[chain.id] = probe.checkedAt === now
      ? { ...cmTransition(previous, probe.proposed, now, probe.proposed === "early_warning"), ...probe, blockAt: probe.blockAt || previous?.blockAt || null,
        height: probe.height || previous?.height || null, source: "rpc" }
      : previous?.source === "rpc" ? previous : value.chains[chain.id];
  }
  value.probeVersion = 5;
  const deferred = relevant.filter(chain => value.probes[chain.id]?.deferredSince).length;
  if (relevant.some(chain => value.probes[chain.id]?.deferredSince && value.probes[chain.id]?.deferredReason !== "dispatch"))
    errors.push("chain_probe_cycle_budget");
  if (relevant.some(chain => value.probes[chain.id]?.deferredReason === "dispatch")) errors.push("chain_probe_dispatch");
  const rows = chainMonitorRows(value, now), groups = new Map();
  for (const row of rows) {
    const key = `block:${row.chain}`;
    if (!groups.has(key)) groups.set(key, { key, kind: "block", state: row.blockState, network: row.network,
      blockAt: row.blockAt, progressAt: row.progressAt, height: row.height, samples: row.samples, source: row.source, targets: [] });
    groups.get(key).targets.push({ exchange: row.exchange, symbol: row.symbol });
    if (row.wallet !== "unknown") groups.set(`wallet:${row.id}`, { key: `wallet:${row.id}`, kind: "wallet", state: row.wallet, network: row.network,
      targets: [{ exchange: row.exchange, symbol: row.symbol }] });
  }
  value.eventStates ||= {};
  for (const group of groups.values()) {
    const previous = value.eventStates[group.key];
    const normal = group.kind === "block" ? "normal" : "working";
    const anomaly = group.kind === "block" ? ["early_warning", "node_delayed", "rpc_delayed", "halt_suspected"].includes(group.state) : ![normal, "unsupported"].includes(group.state);
    if ((anomaly || group.state === normal && previous?.incident) && previous?.state !== group.state) {
      const targets = [...new Map(group.targets.map(row => [`${row.exchange}:${row.symbol}`, row])).values()];
      value.events.unshift({ id: `${now}:${group.key}`, kind: group.kind, state: group.state, at: now,
        network: group.network, targets, recovered: group.state === normal,
        ...(group.kind === "block" ? { blockAt: group.blockAt, progressAt: group.progressAt, height: group.height, samples: group.samples, source: group.source } : {}) });
    }
    // A failed query never closes a previously detected incident.
    if (!["source_error", "checking", "unknown", "progress_idle", "backup_monitor"].includes(group.state)) value.eventStates[group.key] = { state: group.state, incident: anomaly };
  }
  value.eventStates = Object.fromEntries(Object.entries(value.eventStates).filter(([key]) => groups.has(key)));
  value.events = value.events.filter(event => now - event.at < 30 * 86400000).slice(0, 200);
  while (JSON.stringify(value.events).length > 160000) value.events.pop();
  const used = new Set(rows.map(row => row.chain));
  for (const key of Object.keys(value.chains)) if (!used.has(key)) delete value.chains[key];
  for (const key of Object.keys(value.probes)) if (!used.has(key)) delete value.probes[key];
  value.cycle = { budgetMs: CM_CYCLE_BUDGET_MS, elapsedMs: clock() - startedAt, targets: relevant.length, deferred, gapMs: previousCheckedAt ? now - previousCheckedAt : 0 };
  await cmWrite(storage, value);
  return value;
}

export function chainMonitorRows(value, now = Date.now()) {
  const rows = [];
  if (!value) return rows;
  const byName = new Map(), bySymbol = new Map();
  for (const row of value.wallets) {
    for (const name of new Set([cmName(row.name), cmName(row.net)])) {
      if (!byName.has(name)) byName.set(name, new Map());
      byName.get(name).set(row.net, row);
    }
    if (!bySymbol.has(row.symbol)) bySymbol.set(row.symbol, []);
    bySymbol.get(row.symbol).push(row);
  }
  const add = (exchange, market, network, wallet, walletAt, scope = "supported") => {
    const known = cmChain(network.name, network.net);
    const matches = byName.get(cmName(network.name));
    const match = matches?.size === 1 ? matches.values().next().value : null;
    const chain = known?.id || cmUnregisteredChain(network.name, network.net)
      || (exchange === "upbit" ? `upbit:${network.net}` : match ? `upbit:${match.net}` : `bithumb:${network.key || market.symbol}`);
    const observation = value.chains[chain];
    const blockState = !cmFresh(value.checkedAt, now) || observation && !cmFresh(observation.checkedAt, now) ? "source_error" : observation?.state || "unknown";
    rows.push({ id: `${exchange}:${market.symbol}:${scope}:${network.net || network.key || known?.id || "unknown"}`,
      exchange, symbol: market.symbol, name: market.name, network: network.name || "지원 체인 확인 중", chain, scope,
      blockState, blockAt: observation?.blockAt || null, height: observation?.height || null, source: observation?.source || "",
      lastKnownBlockState: observation?.lastKnownState || "unknown", lastKnownWallet: wallet,
      directConfigured: Boolean(known), directProtocol: known?.protocol || (known?.core ? "conflux" : known ? "evm" : ""),
      progressAt: observation?.progressAt || null,
      stateSince: observation?.since || 0,
      monitorReason: known ? known.transactionDriven ? "거래 기반 블록 생성 · 시간만으로 중단 판정 불가" : known.protocol === "quarkchain-root" ? "루트 체인 기준 · 개별 샤드 미포함" : "" : network.name === "지원 체인 확인 중" ? "거래소 지원 체인 정보 확인 필요"
        : ["CC", "Canton", "ICP", "Internet Computer"].some(name => cmName(name) === cmName(network.name) || name === network.net)
          ? "공개 단일 블록 높이가 없는 네트워크" : "공개 메인넷 조회기 추가 검증 필요",
      sourceCheckedAt: observation?.checkedAt || 0, samples: observation?.samples || 0,
      wallet: cmFresh(walletAt, now) ? wallet : "unknown", walletAt: walletAt || 0,
      networkAt: network.at || 0 });
  };
  for (const market of value.catalogs.upbit?.rows || []) {
    const networks = bySymbol.get(market.symbol) || [];
    for (const net of networks.length ? networks : [{ name: "지원 체인 확인 중" }]) add("upbit", market, net, net.wallet || "unknown",
      value.errors.includes("upbit_status") ? 0 : value.walletAt);
  }
  for (const market of value.catalogs.bithumb?.rows || []) {
    const catalog = value.networks[market.symbol];
    const nets = cmFresh(catalog?.at, now, 24 * 3600000) ? catalog.networks : [];
    const bulk = value.bithumb[market.symbol];
    const wallet = bulk ? bulk.deposit && bulk.withdraw ? "working" : bulk.deposit ? "deposit_only" : bulk.withdraw ? "withdraw_only" : "paused" : "unknown";
    // Bulk Bithumb status is asset-wide, never claimed to be per-network status.
    add("bithumb", market, { name: "전체 입출금", key: "asset" }, wallet, value.errors.includes("bithumb_status") ? 0 : value.bithumbAt, "asset");
    for (const net of nets) add("bithumb", market, { ...net, at: catalog.at },
      catalog.error ? "unknown" : net.deposit && net.withdraw ? "working" : net.deposit ? "deposit_only" : net.withdraw ? "withdraw_only" : "paused", catalog.at);
    if (!nets.length) add("bithumb", market, { name: "지원 체인 확인 중" }, "unknown", 0);
  }
  return rows;
}

export function publicChainMonitor(value, now = Date.now()) {
  const rows = chainMonitorRows(value, now);
  const stale = !value || !cmFresh(value.checkedAt, now);
  const networkRows = rows.filter(row => row.scope !== "asset");
  const chains = [...new Map(networkRows.filter(row => row.network !== "지원 체인 확인 중").map(row => [row.chain, row])).values()];
  return { version: 2, probeVersion: value?.probeVersion || 1, checkedAt: value?.checkedAt || 0, stale, errors: value?.errors || [],
    coverage: { total: chains.length, configured: chains.filter(row => row.directConfigured).length,
      responding: chains.filter(row => row.source === "rpc" && row.samples > 0 && row.blockState !== "source_error").length,
      redundantResponding: chains.filter(row => row.source === "rpc" && row.samples >= 2 && row.blockState !== "source_error").length,
      singleSource: chains.filter(row => row.directConfigured && CM_CHAINS.find(chain => chain.id === row.chain)?.urls.length < 2)
        .map(row => ({ chain: row.chain, network: row.network })),
      redundancyDegraded: chains.filter(row => row.directConfigured && row.source === "rpc" && row.samples < 2)
        .map(row => ({ chain: row.chain, network: row.network, responding: row.samples })),
      unidentified: networkRows.filter(row => row.network === "지원 체인 확인 중").map(row => ({ exchange: row.exchange, symbol: row.symbol })),
      backupMonitoring: chains.filter(row => row.source === "upbit_backup" && row.blockState !== "source_error").length,
      exchangeOnly: chains.filter(row => !row.directConfigured && row.source === "upbit").length,
      unidentifiedAssets: new Set(networkRows.filter(row => row.network === "지원 체인 확인 중").map(row => `${row.exchange}:${row.symbol}`)).size,
      unconnected: chains.filter(row => !row.directConfigured).map(row => ({ network: row.network, reason: row.monitorReason })) },
    catalogAges: Object.fromEntries(["upbit", "bithumb"].map(exchange => [exchange, value?.catalogs[exchange]?.at || 0])),
    rows, events: value?.events || [], intervalSeconds: 60 };
}
