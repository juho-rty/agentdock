import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

/**
 * macOS ties keychain access for apps without an Apple team ID to each build's code hash, so a
 * self-signed AgentDock asked for the login password after every update. On macOS, desktop
 * secrets are sealed with a random key kept in a file only this user can read instead.
 */
const MAGIC = Uint8Array.of(0x41, 0x44, 0x4b, 0x31); // "ADK1"
const IV_BYTES = 12;
const KEY_BYTES = 32;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export const DesktopLocalSecretKeyOperation = Schema.Literals([
  "read-key",
  "create-key",
  "seal",
  "open",
]);
export type DesktopLocalSecretKeyOperation = typeof DesktopLocalSecretKeyOperation.Type;

export class DesktopLocalSecretKeyError extends Schema.TaggedError<DesktopLocalSecretKeyError>()(
  "DesktopLocalSecretKeyError",
  {
    operation: DesktopLocalSecretKeyOperation,
    keyPath: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Local secret key ${this.operation} failed at ${this.keyPath}.`;
  }
}

/** True for bytes this module sealed; Electron safeStorage output never starts with the marker. */
export const isLocallySealed = (value: Uint8Array): boolean =>
  value.length > MAGIC.length + IV_BYTES && MAGIC.every((byte, index) => value[index] === byte);

export interface DesktopLocalSecretKey {
  readonly seal: (value: string) => Effect.Effect<Uint8Array, DesktopLocalSecretKeyError>;
  readonly open: (value: Uint8Array) => Effect.Effect<string, DesktopLocalSecretKeyError>;
}

export const make = Effect.fn("DesktopLocalSecretKey.make")(function* (keyPath: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const random = yield* SecureRandom.SecureRandom;
  const fail = (operation: DesktopLocalSecretKeyOperation) => (cause: unknown) =>
    new DesktopLocalSecretKeyError({ operation, keyPath, cause });

  const readKey = fileSystem.readFile(keyPath).pipe(Effect.mapError(fail("read-key")));
  const createKey = Effect.gen(function* () {
    const raw = yield* random.randomBytes(KEY_BYTES);
    yield* fileSystem.makeDirectory(path.dirname(keyPath), { recursive: true });
    // Exclusive create, so a racing writer's key wins and is read back instead.
    yield* fileSystem.writeFile(keyPath, raw, { flag: "wx", mode: 0o600 });
    return raw;
  }).pipe(Effect.mapError(fail("create-key")));

  // A key of the wrong size is reported, never replaced: replacing it would orphan every secret.
  const loadKey = Effect.gen(function* () {
    const exists = yield* fileSystem.exists(keyPath).pipe(Effect.mapError(fail("read-key")));
    const raw = exists ? yield* readKey : yield* createKey.pipe(Effect.catch(() => readKey));
    if (raw.length !== KEY_BYTES) {
      return yield* fail("read-key")(
        new Error(`Expected a ${KEY_BYTES}-byte key, found ${raw.length} bytes.`),
      );
    }
    return yield* Effect.tryPromise({
      try: () =>
        globalThis.crypto.subtle.importKey("raw", new Uint8Array(raw), { name: "AES-GCM" }, false, [
          "encrypt",
          "decrypt",
        ]),
      catch: fail("read-key"),
    });
  });

  return {
    seal: Effect.fn("DesktopLocalSecretKey.seal")(function* (value: string) {
      const key = yield* loadKey;
      const iv = new Uint8Array(yield* random.randomBytes(IV_BYTES));
      const sealed = yield* Effect.tryPromise({
        try: () =>
          globalThis.crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, textEncoder.encode(value)),
        catch: fail("seal"),
      });
      const output = new Uint8Array(MAGIC.length + IV_BYTES + sealed.byteLength);
      output.set(MAGIC, 0);
      output.set(iv, MAGIC.length);
      output.set(new Uint8Array(sealed), MAGIC.length + IV_BYTES);
      return output;
    }),
    open: Effect.fn("DesktopLocalSecretKey.open")(function* (value: Uint8Array) {
      if (!isLocallySealed(value)) {
        return yield* fail("open")(new Error("The value was not sealed with the local key."));
      }
      const key = yield* loadKey;
      const iv = value.slice(MAGIC.length, MAGIC.length + IV_BYTES);
      const sealed = value.slice(MAGIC.length + IV_BYTES);
      const opened = yield* Effect.tryPromise({
        try: () => globalThis.crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, sealed),
        catch: fail("open"),
      });
      return textDecoder.decode(opened);
    }),
  } satisfies DesktopLocalSecretKey;
});
