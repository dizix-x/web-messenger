import { Navigate, Route, Routes } from "react-router-dom";
import { useAuth } from "./auth";
import { LoginPage } from "./pages/LoginPage";
import { SetupPage } from "./pages/SetupPage";
import { ChangePasswordPage } from "./pages/ChangePasswordPage";
import { AdminPage } from "./pages/AdminPage";
import { MessengerPage } from "./pages/MessengerPage";
import { ProfilePage } from "./pages/ProfilePage";

function Guard({
  children,
  admin,
  setup,
  passwordChange,
}: {
  children: React.ReactNode;
  admin?: boolean;
  setup?: boolean;
  passwordChange?: boolean;
}) {
  const { user, loading, needsSetup, needsPasswordChange } = useAuth();
  if (loading) {
    return (
      <div className="app-shell" style={{ alignItems: "center", justifyContent: "center" }}>
        <div className="badge" style={{ animation: "pulse-soft 1.4s ease infinite" }}>
          Загрузка…
        </div>
      </div>
    );
  }
  if (!user) return <Navigate to="/login" replace />;
  if (needsSetup && !setup) return <Navigate to="/setup" replace />;
  if (!needsSetup && setup) return <Navigate to="/app" replace />;
  if (needsPasswordChange && !passwordChange && !needsSetup) {
    return <Navigate to="/change-password" replace />;
  }
  if (!needsPasswordChange && passwordChange) {
    return <Navigate to={user.isAdmin ? "/admin" : "/app"} replace />;
  }
  if (admin && !user.isAdmin) return <Navigate to="/app" replace />;
  return <>{children}</>;
}

export function App() {
  const { user, loading, needsSetup, needsPasswordChange } = useAuth();

  return (
    <Routes>
      <Route
        path="/login"
        element={
          loading ? null : user ? (
            <Navigate
              to={
                needsSetup
                  ? "/setup"
                  : needsPasswordChange
                    ? "/change-password"
                    : user.isAdmin
                      ? "/admin"
                      : "/app"
              }
            />
          ) : (
            <LoginPage />
          )
        }
      />
      <Route
        path="/setup"
        element={
          <Guard setup>
            <SetupPage />
          </Guard>
        }
      />
      <Route
        path="/change-password"
        element={
          <Guard passwordChange>
            <ChangePasswordPage />
          </Guard>
        }
      />
      <Route
        path="/admin"
        element={
          <Guard admin>
            <AdminPage />
          </Guard>
        }
      />
      <Route
        path="/app"
        element={
          <Guard>
            <MessengerPage />
          </Guard>
        }
      />
      <Route
        path="/profile"
        element={
          <Guard>
            <ProfilePage />
          </Guard>
        }
      />
      <Route path="*" element={<Navigate to="/login" replace />} />
    </Routes>
  );
}
