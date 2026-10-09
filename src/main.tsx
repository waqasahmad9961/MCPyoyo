import React from "react";
import ReactDOM from "react-dom/client";

async function start() {
  if (import.meta.env.DEV && new URLSearchParams(location.search).has("mock")) await import("./devMock");
  const { default: App } = await import("./App");
  ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  );
}
start();
