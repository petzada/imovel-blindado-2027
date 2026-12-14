import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { TAX_ENGINE_VERSION } from "@tax-engine/index";

function AppPlaceholder() {
  return (
    <main className="min-h-screen flex items-center justify-center p-6">
      <div className="max-w-md text-center space-y-2">
        <h1 className="text-2xl font-semibold">ImóvelBlindado 2027</h1>
        <p className="text-sm opacity-75">
          Plataforma em inicialização (tax-engine v{TAX_ENGINE_VERSION}).
        </p>
      </div>
    </main>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/app/*" element={<AppPlaceholder />} />
        <Route path="*" element={<Navigate to="/app" replace />} />
      </Routes>
    </BrowserRouter>
  );
}

export default App;
