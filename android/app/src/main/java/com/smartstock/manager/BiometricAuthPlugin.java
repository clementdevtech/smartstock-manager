package com.smartstock.manager;

import android.os.Build;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

@CapacitorPlugin(name = "BiometricAuth")
public class BiometricAuthPlugin extends Plugin {
    private static final String KEY_ALIAS = "smartstock_biometric_login";
    private static final String PREFERENCES = "smartstock_biometric_login";
    private static final String TOKEN_KEY = "encrypted_token";
    private static final String IV_KEY = "token_iv";
    private static final int MAX_TOKEN_LENGTH = 8192;

    @PluginMethod
    public void status(PluginCall call) {
        int result = BiometricManager.from(getContext())
            .canAuthenticate(BiometricManager.Authenticators.BIOMETRIC_STRONG);
        JSObject status = new JSObject();
        status.put(
            "supported",
            result != BiometricManager.BIOMETRIC_ERROR_NO_HARDWARE
        );
        status.put("available", result == BiometricManager.BIOMETRIC_SUCCESS);
        status.put(
            "hasCredential",
            getContext().getSharedPreferences(PREFERENCES, 0).contains(TOKEN_KEY)
        );
        call.resolve(status);
    }

    @PluginMethod
    public void enable(PluginCall call) {
        String token = call.getString("token");
        if (token == null || token.isEmpty() || token.length() > MAX_TOKEN_LENGTH) {
            call.reject("A valid sign-in session is required to enable biometric sign-in.");
            return;
        }

        try {
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKey());
            authenticate(call, cipher, token);
        } catch (Exception error) {
            call.reject("Could not prepare secure biometric sign-in.", error);
        }
    }

    @PluginMethod
    public void authenticate(PluginCall call) {
        try {
            android.content.SharedPreferences preferences =
                getContext().getSharedPreferences(PREFERENCES, 0);
            String encryptedToken = preferences.getString(TOKEN_KEY, null);
            String encodedIv = preferences.getString(IV_KEY, null);
            if (encryptedToken == null || encodedIv == null) {
                call.reject("No biometric sign-in is saved on this device.");
                return;
            }

            byte[] iv = Base64.decode(encodedIv, Base64.NO_WRAP);
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(
                Cipher.DECRYPT_MODE,
                getOrCreateKey(),
                new GCMParameterSpec(128, iv)
            );
            authenticate(call, cipher, null);
        } catch (Exception error) {
            try {
                clearSavedCredential();
            } catch (Exception cleanupError) {
                android.util.Log.e(
                    "BiometricAuth",
                    "Could not clear invalid saved biometric sign-in.",
                    cleanupError
                );
            }
            call.reject("The saved biometric sign-in is no longer available. Sign in with your password.", error);
        }
    }

    @PluginMethod
    public void clear(PluginCall call) {
        try {
            clearSavedCredential();
            call.resolve();
        } catch (Exception error) {
            call.reject("Could not remove biometric sign-in from this device.", error);
        }
    }

    private SecretKey getOrCreateKey() throws Exception {
        KeyStore keyStore = KeyStore.getInstance("AndroidKeyStore");
        keyStore.load(null);
        SecretKey existingKey = (SecretKey) keyStore.getKey(KEY_ALIAS, null);
        if (existingKey != null) return existingKey;

        KeyGenerator generator = KeyGenerator.getInstance(
            KeyProperties.KEY_ALGORITHM_AES,
            "AndroidKeyStore"
        );
        KeyGenParameterSpec.Builder spec = new KeyGenParameterSpec.Builder(
            KEY_ALIAS,
            KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT
        )
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setUserAuthenticationRequired(true)
            .setUserAuthenticationValidityDurationSeconds(-1);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            spec.setInvalidatedByBiometricEnrollment(true);
        }
        generator.init(spec.build());
        return generator.generateKey();
    }

    private void authenticate(PluginCall call, Cipher cipher, String tokenToSave) {
        getActivity().runOnUiThread(() -> {
            try {
                BiometricPrompt prompt = new BiometricPrompt(
                    getActivity(),
                    ContextCompat.getMainExecutor(getContext()),
                    new BiometricPrompt.AuthenticationCallback() {
                    @Override
                    public void onAuthenticationSucceeded(
                        BiometricPrompt.AuthenticationResult result
                    ) {
                        try {
                            Cipher authenticatedCipher = result.getCryptoObject().getCipher();
                            if (tokenToSave != null) {
                                byte[] encrypted = authenticatedCipher.doFinal(
                                    tokenToSave.getBytes(StandardCharsets.UTF_8)
                                );
                                boolean saved = getContext()
                                    .getSharedPreferences(PREFERENCES, 0)
                                    .edit()
                                    .putString(
                                        TOKEN_KEY,
                                        Base64.encodeToString(encrypted, Base64.NO_WRAP)
                                    )
                                    .putString(
                                        IV_KEY,
                                        Base64.encodeToString(
                                            authenticatedCipher.getIV(),
                                            Base64.NO_WRAP
                                        )
                                    )
                                    .commit();
                                if (!saved) {
                                    throw new IllegalStateException(
                                        "Could not save encrypted sign-in data."
                                    );
                                }
                                call.resolve();
                                return;
                            }

                            String encryptedToken = getContext()
                                .getSharedPreferences(PREFERENCES, 0)
                                .getString(TOKEN_KEY, null);
                            byte[] clearToken = authenticatedCipher.doFinal(
                                Base64.decode(encryptedToken, Base64.NO_WRAP)
                            );
                            JSObject resultObject = new JSObject();
                            resultObject.put(
                                "token",
                                new String(clearToken, StandardCharsets.UTF_8)
                            );
                            call.resolve(resultObject);
                        } catch (Exception error) {
                            try {
                                clearSavedCredential();
                            } catch (Exception cleanupError) {
                                android.util.Log.e(
                                    "BiometricAuth",
                                    "Could not clear invalid saved biometric sign-in.",
                                    cleanupError
                                );
                            }
                            call.reject("Biometric sign-in could not be completed.", error);
                        }
                    }

                    @Override
                    public void onAuthenticationError(int errorCode, CharSequence errorString) {
                        call.reject("Biometric authentication was not completed.");
                    }
                    }
                );
                BiometricPrompt.PromptInfo promptInfo = new BiometricPrompt.PromptInfo.Builder()
                    .setTitle("SmartStock sign-in")
                    .setSubtitle(
                        tokenToSave == null
                            ? "Confirm your fingerprint to sign in"
                            : "Confirm your fingerprint to enable quick sign-in"
                    )
                    .setNegativeButtonText("Cancel")
                    .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG)
                    .build();
                prompt.authenticate(promptInfo, new BiometricPrompt.CryptoObject(cipher));
            } catch (Exception error) {
                call.reject("Biometric authentication is unavailable on this device.", error);
            }
        });
    }

    private void clearSavedCredential() {
        boolean cleared = getContext().getSharedPreferences(PREFERENCES, 0)
            .edit()
            .remove(TOKEN_KEY)
            .remove(IV_KEY)
            .commit();
        if (!cleared) {
            throw new IllegalStateException("Could not clear saved biometric sign-in data.");
        }
        try {
            KeyStore keyStore = KeyStore.getInstance("AndroidKeyStore");
            keyStore.load(null);
            keyStore.deleteEntry(KEY_ALIAS);
        } catch (Exception error) {
            throw new IllegalStateException("Could not remove the biometric encryption key.", error);
        }
    }
}
