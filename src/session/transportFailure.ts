import { ConnectionError, type ConnectionFailureCode } from '@todex/protocol/connectionError';
import { TransportCryptoError } from '@todex/protocol/secureChannel';
import {
  BackendUpgradeRequiredError,
  EncryptionRequiredError,
  InvalidPinnedKeyError,
  TransportPolicyError,
  TransportRepairRequiredError,
} from '@todex/protocol/secureTransport';
import { SocketVerificationError } from '@todex/protocol/socketVerification';
import { t } from '../i18n';

export type TransportFailure = {
  message: string;
  retryable: boolean;
  code: ConnectionFailureCode;
  /** Only pairing again can fix it. */
  needsRepair: boolean;
};

/** Classifies transport-layer failures (the desktop's `describeTransportFailure`, with this app's wording). */
export function describeTransportFailure(error: unknown): TransportFailure | null {
  const repair = (message: string): TransportFailure => ({ message, retryable: false, code: 'encryption_required', needsRepair: true });
  if (error instanceof EncryptionRequiredError || error instanceof InvalidPinnedKeyError) return repair(t('link.repairNeeded'));
  if (error instanceof TransportRepairRequiredError) {
    return repair(error.required === null ? t('link.repairNeeded') : t('link.repairProtocol', { protocol: error.required }));
  }
  if (error instanceof BackendUpgradeRequiredError) {
    return { message: t('transport.backendUpgradeRequired'), retryable: false, code: 'protocol_mismatch', needsRepair: false };
  }
  if (error instanceof TransportPolicyError) {
    const failure = (message: string, retryable: boolean, code: ConnectionFailureCode): TransportFailure => ({ message, retryable, code, needsRepair: false });
    switch (error.reason) {
      case 'outdated': return failure(t('transport.backendOutdated'), false, 'protocol_mismatch');
      case 'invalid': return failure(t('transport.invalidPolicy'), false, 'protocol_mismatch');
      case 'timeout': return failure(t('sess.backendStartTimeout'), true, 'backend_unreachable');
      case 'unreachable': return failure(t('transport.policyUnreachable'), true, 'backend_unreachable');
      default: return failure(t('transport.cannotConfirmPolicy'), error.retryable, 'backend_unreachable');
    }
  }
  if (error instanceof TransportCryptoError
    || (error instanceof ConnectionError && error.backendCode === 'TRANSPORT_CRYPTO_FAILED')) {
    return { message: t('link.cryptoFailed'), retryable: true, code: 'protocol_mismatch', needsRepair: false };
  }
  if (error instanceof ConnectionError && error.backendCode === 'PROTOCOL_UPGRADE_REQUIRED') return repair(t('link.repairNeeded'));
  if (error instanceof SocketVerificationError) {
    return { message: t('link.notVerified'), retryable: error.retryable, code: 'protocol_mismatch', needsRepair: !error.retryable };
  }
  return null;
}

/** Any other connection failure, worded by its failure code. */
export function describeConnectionError(error: unknown): TransportFailure {
  const transport = describeTransportFailure(error);
  if (transport) return transport;
  if (error instanceof ConnectionError) {
    return { message: t(`conn.failure.${error.code}`), retryable: error.retryable, code: error.code, needsRepair: error.code === 'authentication_failed' };
  }
  return { message: error instanceof Error ? error.message : String(error), retryable: true, code: 'backend_unreachable', needsRepair: false };
}
