import { useMemo, useRef } from "react";
import { authClient } from "./client";

export type AppUser = {
  id: string;
  displayName: string | null;
  primaryEmail: string | null;
  profileImageUrl: string | null;
};

export type CurrentUserState = {
  /** null khi đang tải phiên HOẶC chưa đăng nhập; xem isPending để phân biệt. */
  user: AppUser | null;
  isPending: boolean;
};

export function useCurrentUserState(): CurrentUserState {
  const { data, isPending: rawPending } = authClient.useSession();
  // Better Auth đặt isPending=true cả khi tải lại phiên lúc người dùng quay lại tab (data đang là null
  // vì chưa đăng nhập). Nếu dùng thẳng thì màn "Đang mở ca…" thay thế form và form mất hết chữ đã nhập.
  // Chỉ coi là "đang tải" ở lần tải đầu tiên.
  const settled = useRef(false);
  if (!rawPending) settled.current = true;
  const isPending = rawPending && !settled.current;
  const id = data?.user.id;
  const displayName = data?.user.name ?? null;
  const primaryEmail = data?.user.email ?? null;
  const profileImageUrl = data?.user.image ?? null;
  const user = useMemo<AppUser | null>(
    () => (id ? { id, displayName, primaryEmail, profileImageUrl } : null),
    [id, displayName, primaryEmail, profileImageUrl],
  );
  return useMemo(() => ({ user, isPending }), [user, isPending]);
}

export function useCurrentUser(): AppUser | null {
  return useCurrentUserState().user;
}
