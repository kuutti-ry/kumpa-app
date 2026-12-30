// Where a phone asks for an update, https://updates.<domain>/manifest, is one
// address for every build (ADR-087 §3). What the phone is and which native
// build it has are in two headers; this function names the file for them, so
// the bucket needs no service in front of it. The two values become a path, so
// only the two platforms and a fingerprint pass. The path is rewritten before
// CloudFront looks in its cache: each file is an entry of its own.
// biome-ignore lint/correctness/noUnusedVariables: CloudFront calls the function named handler
function handler(event) {
  const request = event.request;
  const platform = request.headers["expo-platform"]?.value ?? "";
  const runtime = request.headers["expo-runtime-version"]?.value ?? "";
  if (!/^(ios|android)$/.test(platform) || !/^[0-9a-f]{40}$/.test(runtime)) {
    return { statusCode: 400, statusDescription: "Bad Request" };
  }
  request.uri = `/manifest/${platform}/${runtime}`;
  return request;
}
