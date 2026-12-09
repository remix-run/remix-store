import { clientEntry, css, on, type Handle } from "remix/component";

export const Counter = clientEntry(
  import.meta.url,
  function Counter(handle: Handle<{ initialCount: number }>) {
    let count = handle.props.initialCount;

    return () => (
      <button
        type="button"
        mix={[
          css({
            background: "#fff",
            border: 0,
            borderRadius: "999px",
            color: "#000",
            cursor: "pointer",
            font: "inherit",
            padding: "0.75rem 1rem",
          }),
          on("click", () => {
            count++;
            handle.update();
          }),
        ]}
      >
        Hydration check: {count}
      </button>
    );
  },
);
