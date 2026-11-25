// Pont pour les tests Foundry (vm.ffi) : node ffi.mjs <seed 0x32o> <digest 0x32o>
// Imprime abi.encode(bytes blob, bytes sig) en hex, sans retour à la ligne.
import { AbiCoder } from 'ethers';
import { makeKey, signDigest } from './cli.mjs';
import { hexToBytes } from './zknox/mldsa65.js';

const [seed, digest] = process.argv.slice(2);
const k = makeKey(hexToBytes(seed));
process.stdout.write(AbiCoder.defaultAbiCoder().encode(['bytes', 'bytes'], [k.blob, signDigest(k, digest)]));
