import { ElevenLabsClient } from '@elevenlabs/elevenlabs-js';
import { type Secret } from '@studio/core/secrets';

/**
 * Builds an official ElevenLabs SDK client for live mode. The key comes from
 * `ProviderModeService.credentialFor('elevenlabs')` (environment, then Keychain), never from
 * `process.env` here: the `SecretsModule` stays the only reader of the environment. The key is
 * passed as a supplier, so it is revealed only when the SDK builds each request header and is
 * never stored as a plain string on the client.
 */
export function createElevenLabsSdkClient(credential: Secret): ElevenLabsClient {
  return new ElevenLabsClient({ apiKey: () => credential.revealForProviderCall() });
}
