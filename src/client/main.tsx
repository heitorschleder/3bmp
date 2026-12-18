import { render } from "preact";
import { Toaster } from "@/components/ui/sonner";
import { App } from "./ui/App";
import "./styles.css";

render(
  <>
    <App />
    <Toaster position="top-center" />
  </>,
  document.getElementById("app")!,
);
