import { Stack, useLocalSearchParams } from "expo-router";
import { SignInScreen, useSession } from "@/features/identity";

const first = (value: string | string[] | undefined): string | undefined =>
  Array.isArray(value) ? value[0] : value;

/** `fi.kumpa://auth?code=…` or `?error=…` (with `&until=`, `&reason=` and `&case=`): the bank login's return lands here (#36). */
export default function AuthReturnRoute() {
  const params = useLocalSearchParams<{
    code?: string;
    error?: string;
    until?: string;
    reason?: string;
    case?: string;
  }>();
  const { status } = useSession();
  return (
    <>
      {/* Under this screen lies the start, which a swipe back would show beside a
          sign-in still under way (#870). The screen's own arrow is the way back,
          drawn once the sign-in has its answer. A link can also open this screen
          over somebody signed in, whom the arrow does not take back to theirs. */}
      <Stack.Screen options={{ gestureEnabled: status === "signed-in" }} />
      <SignInScreen
        code={first(params.code)}
        error={first(params.error)}
        until={first(params.until)}
        reason={first(params.reason)}
        caseNumber={first(params.case)}
      />
    </>
  );
}
