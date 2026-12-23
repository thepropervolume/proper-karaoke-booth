import java.io.File;
import java.io.InputStream;
import java.security.KeyStore;
import java.security.CodeSigner;
import java.security.cert.Certificate;
import java.security.cert.X509Certificate;
import java.util.Arrays;
import java.util.Enumeration;
import java.util.Locale;
import java.util.jar.JarEntry;
import java.util.jar.JarFile;
import java.nio.charset.StandardCharsets;

/** Read every entry so the JAR verifier checks its signature before release. */
class VerifyPlayAab {
  private static boolean signatureMetadata(String name) {
    String upper = name.toUpperCase(Locale.ROOT);
    if (!upper.startsWith("META-INF/")) return false;
    String leaf = upper.substring("META-INF/".length());
    if (leaf.contains("/")) return false;
    return leaf.equals("MANIFEST.MF") || leaf.endsWith(".SF") || leaf.endsWith(".RSA") ||
      leaf.endsWith(".DSA") || leaf.endsWith(".EC") || leaf.startsWith("SIG-");
  }
  public static void main(String[] args) {
    char[] password = null;
    try {
      if (args.length != 1) throw new Exception();
      String location = System.getenv("TPV_PLAY_KEYSTORE"), alias = System.getenv("TPV_PLAY_KEY_ALIAS"), secret = System.getenv("TPV_PLAY_STORE_PASSWORD");
      String appId = System.getenv("TPV_PLAY_EXPECTED_GOOGLE_APP_ID"), senderId = System.getenv("TPV_PLAY_EXPECTED_FCM_SENDER_ID");
      boolean push = appId != null || senderId != null;
      if (push && (appId == null || senderId == null || !appId.matches("1:[0-9]+:android:[a-fA-F0-9]{8,128}") ||
          !senderId.matches("[1-9][0-9]{5,19}"))) throw new Exception();
      if (location == null || alias == null || secret == null) throw new Exception();
      password = secret.toCharArray();
      KeyStore store = KeyStore.getInstance(new File(location), password);
      Certificate expected = store.getCertificate(alias);
      if (!(expected instanceof X509Certificate)) throw new Exception();
      ((X509Certificate) expected).checkValidity();
      byte[] target = expected.getEncoded();
      boolean config = false, manifest = false, pushResources = false;
      try (JarFile jar = new JarFile(new File(args[0]), true)) {
        Enumeration<JarEntry> entries = jar.entries();
        while (entries.hasMoreElements()) {
          JarEntry entry = entries.nextElement();
          if (entry.isDirectory()) continue;
          String name = entry.getName();
          try (InputStream stream = jar.getInputStream(entry)) {
            if (push && name.equals("base/resources.pb")) {
              byte[] bytes = stream.readNBytes(16 * 1024 * 1024 + 1);
              if (bytes.length > 16 * 1024 * 1024) throw new Exception();
              String resources = new String(bytes, StandardCharsets.ISO_8859_1);
              pushResources = resources.contains("google_app_id") && resources.contains(appId) &&
                resources.contains("gcm_defaultSenderId") && resources.contains(senderId);
            } else stream.transferTo(java.io.OutputStream.nullOutputStream());
          }
          config |= name.equals("BundleConfig.pb");
          manifest |= name.equals("base/manifest/AndroidManifest.xml");
          if (signatureMetadata(name)) continue;
          CodeSigner[] signers = entry.getCodeSigners();
          if (signers == null || signers.length != 1) throw new Exception();
          boolean matched = false;
          if (signers != null) for (CodeSigner signer : signers) {
            var chain = signer.getSignerCertPath().getCertificates();
            if (!chain.isEmpty() && Arrays.equals(chain.get(0).getEncoded(), target)) matched = true;
          }
          if (!matched) throw new Exception();
        }
      }
      if (!config || !manifest || (push && !pushResources)) throw new Exception();
    } catch (Exception error) {
      System.err.println("Play bundle signature verification failed.");
      System.exit(1);
    } finally { if (password != null) Arrays.fill(password, (char) 0); }
  }
}
