import React from "react";
import ReactDOM from "react-dom/client";
import { createBrowserRouter, RouterProvider } from "react-router-dom";

import App from "./App";
import AudioInteractions from "./platform/audio/AudioInteractions";
import "./styles/global.css";

const router = createBrowserRouter([{
  path: "*",
  element: <><AudioInteractions /><App /></>,
}]);

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode><RouterProvider router={router} /></React.StrictMode>
);
