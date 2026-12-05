import { Contract, Interface, Wallet, ZeroAddress, getAddress, id, parseUnits } from 'ethers';

const ABI = [
  'function account() view returns (address)',
  'function supplierId() view returns (uint256)',
  'function record(address,uint128,bytes32)',
  'event TrialRecorded(bytes32 indexed invoiceId,address indexed payTo,address indexed submittedBy,uint256 amount,uint8 outcome,uint8 reason,uint8 verdict)',
];
const iface = new Interface(ABI);
const GAS_LIMIT = 250_000n;
const COOLDOWN_MS = 15_000;

export function parseTrial(input) {
  const { payTo, amount, invoice } = input ?? {};
  if (typeof invoice !== 'string' || !invoice.trim() || invoice.length > 80) {
    throw new Error('Enter an invoice reference of 1–80 characters.');
  }
  if (typeof amount !== 'string' || !/^\d{1,6}(\.\d{1,6})?$/.test(amount) || !parseUnits(amount, 6)) {
    throw new Error('Enter a positive amount with up to six decimal places.');
  }
  const address = getAddress(payTo);
  if (address === ZeroAddress) throw new Error('Enter a nonzero recipient address.');
  return { payTo: address, amount: parseUnits(amount, 6), invoiceId: id(invoice.trim()) };
}

export function createTrial({ provider, address, key, expectedAccount, maxGasPrice }) {
  const wallet = new Wallet(key, provider);
  const contract = new Contract(address, ABI, wallet);
  const gasPriceLimit = BigInt(maxGasPrice);
  if (gasPriceLimit <= 0n) throw new Error('JUDGE_MAX_GAS_PRICE_WEI must be positive.');
  let busy = false;
  let next = 0;

  return {
    async submit({ payTo, amount, invoiceId }) {
      if (busy || Date.now() < next) return null;
      busy = true;
      next = Date.now() + COOLDOWN_MS;
      try {
        const [account, supplierId, latest, pending, fees] = await Promise.all([
          contract.account(), contract.supplierId(), provider.getTransactionCount(wallet.address, 'latest'),
          provider.getTransactionCount(wallet.address, 'pending'), provider.getFeeData(),
        ]);
        if (getAddress(account) !== getAddress(expectedAccount) || supplierId !== 0n) throw new Error('Incorrect trial configuration.');
        if (latest !== pending) return null;
        if (!fees.gasPrice || fees.gasPrice > gasPriceLimit) throw new Error('Gas price exceeds the demo limit.');
        const tx = await contract.record(payTo, amount, invoiceId, {
          type: 0, gasLimit: GAS_LIMIT, gasPrice: fees.gasPrice, nonce: latest,
        });
        return { hash: tx.hash };
      } finally {
        busy = false;
      }
    },
    async receipt(hash) {
      const receipt = await provider.getTransactionReceipt(hash);
      if (!receipt) return null;
      if (receipt.to?.toLowerCase() !== contract.target.toLowerCase()) return { error: 'Transaction does not belong to this trial.' };
      if (receipt.status !== 1) return { error: 'The transaction reverted.' };
      for (const log of receipt.logs) {
        if (log.address.toLowerCase() !== contract.target.toLowerCase()) continue;
        const event = iface.parseLog(log);
        if (event?.name === 'TrialRecorded') {
          return { outcome: Number(event.args.outcome), reason: Number(event.args.reason), verdict: Number(event.args.verdict) };
        }
      }
      return { error: 'The receipt has no invoice decision.' };
    },
  };
}
