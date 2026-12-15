import { ROBINHOOD } from './robinhoodConfig';

// Reviewed on Robinhood Chain (4663), 2026-12-15. Address records, creation
// transactions and implementations are linked from /address/{holder} on
// Robinhood Blockscout. Never infer ownership from a balance or another chain.
// A null name means a confirmed contract with no reliable public name.
const contracts = new Map<string, string | null>([
  ['0x358201f49bb186771d79299802fea636ea1b2a27', 'IXS Migration'],
  [ROBINHOOD.poolManager, 'Uniswap V4'],
  // Created by Definitive's TradingVaultFactory.
  ['0x372d7088c5b95e08abc17209045d3a1dd90dce43', 'Definitive Trading Vault'],
  // BeaconProxy -> UniV4StandardModuleV2Private.
  ['0xcf1274cb411798fe925246eb987bd16c3af068b8', 'Arrakis V4 Module'],
  ['0x9f97bf803783f3b15d955fa99f2e922db0fb8190', 'Safe Wallet'],
  ['0xf69b85f43067b6a82c76ceb6ad96bbf48c614af6', 'Beacon Proxy'],

  // Also cover contracts below the current cutoff in case their ranks change.
  ['0x0e867974275cd31c25015c2753c9d75f9f355379', null],
  ['0x20f6ee51340adeed01a59b0e65cb3703f3dc860c', 'DEX Aggregator'],
  ['0x25ac5f76af9c1350e63335f593596f9ecc968fc0', 'Fee Collector'],
  ['0x32ea82c2b03cb072afd67af9041822c9caa922a8', 'RobinHoodSettler'],
  ['0x4b97980e21d5fbfe8edd2ae0bb07e8174059d9ee', null],
  ['0x4f922d5b15e6691e0469663e4f5c4177f23c5faf', 'Vault'],
  ['0x69a3136b94daa2dd4a76c5c1560e0d95dc9022ba', 'Safe Wallet'],
  ['0x6a58e1a8e3d8fb6c9b19483dbe5fc50aa7b5da27', 'Fee Collector'],
  ['0x7282249282902e1f99c2cb0a04230091bd30fe3a', 'TokenChwomper'],
  ['0x7f04ceedfca4f7dc3d93d8b67b6ed4910120888f', 'Fee Collector'],
  ['0x8f10b468b06c6fd214b65f87778827f7d113f996', null],
  ['0x9008d19f58aabd9ed0d60971565aa8510560ab41', 'CoW Protocol Settlement'],
  ['0xa46af13d1b18817324df47d0f22733b9ea1e9f36', 'ERC-7760 Proxy'],
  ['0xa79d414c1aca8ec2e8c7acbb21388f6c6ebaa798', 'ERC-7760 Proxy'],
  ['0xadd2cd3cc36f91c63cc5b2eeba352b2b10e2aea0', null],
  ['0xae3fba9dbc5226a23e4e95ee2c729143d3db5c6e', 'Nonlinear Swap Module'],
  ['0xb055000003bf2ffe3a9263c3dcf22b13c68ca412', null],
  ['0xb36599414542f6630d411485d968f25592ca9091', null],
  ['0xc32f831a63dc26c3e386cd3d93dff4edbe24a8de', 'Fee Collector Factory'],
  ['0xe6eeda550918638529c6cf2ea14f9ea0572d6f88', null],
  ['0xf69cd0fe7280773bb9b7c93ab68420d07290afa9', null],
  ['0xfaad4700e73b4098e283420d6027b51fe71cd09f', null],
  ['0xfee5fee50000062bd986e86502c5acdf989067a0', 'TokenJar'],
]);

// EIP-7702 delegation does not turn a wallet into a contract.
const wallets = new Map([
  // Operator-confirmed wallet numbers are independent of balance and rank.
  ['0xd28909f3fcf18d6e9e0feb934d2ecdb312570edc', 'Development Funds 1'],
  ['0x1c177ad7b139141d45a5c91aa522ff9d3508d682', 'Development Funds 2'],
  ['0x84c74919014f3c1c8e4a9a20f388872922a7e260', 'Development Funds 3'],
  ['0xf64c3ffdc6626b629302b3ce861a7d4ff50314e0', 'Development Funds 4'],
  ['0x9ed9a7b88a1e173fb76af94598ce9bc6f9b7321f', 'Development Funds 5'],
  ['0xd04517061d5e0ff0aa73472be2a358cd7380b6fb', 'Development Funds 6'],
  ['0x4f4abecdbb58893d75eb2753e8ff69b488ee313e', 'Development Funds 7'],
  ['0x7fd6042346f7ed1259a679d69256bcbb62042efd', 'Development Funds 8'],
  ['0x6a2f6382e51a97b07d5e40a458003c79db24e248', 'Development Funds 9'],
  ['0xe8a6796bec22104990daf70f8ba5377da05b1689', 'Development Funds 10'],

  // Public explorer names and historical roles. Recheck ENS names on review.
  ['0x6b27cf95414bd327395c87f302e85d6361799208', 'Initial Migration Admin'],
  ['0x11f81bf5ad3f7e373adcacfc59940b1eb4e6f3da', 'ixswaptop20.eth'],
  ['0xbd564f813c7cb069c3214a1874b46a1607a51dca', 'marcelfleischer.eth'],
  ['0x723d788ae46b25deea783fb8b23833c12aa6db5a', 'stanbel.eth'],
  ['0x0a90b83884870046b73441af03b76c35c1d21763', 'nachobread.eth'],
  ['0x101ecf03d90452f5a6f54abafed3334a41434405', 'drunkdriver.evilempire.eth'],
  ['0xe56169888ab88d11c6ad4247b8650e72566f8569', 'prototypezero.eth'],
]);

export function robinhoodHolderLabel(holder: string) {
  const isContract = contracts.has(holder);
  return { isContract, label: (isContract ? contracts : wallets).get(holder) ?? null };
}
