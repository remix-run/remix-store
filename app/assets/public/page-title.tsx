import { clientEntry, css, ref, type Handle } from "remix/component";

const SUPPORTS_VIEW_TIMELINE =
  "(animation-timeline: view()) and (animation-range: exit 0% exit 100%)";

export const PageTitle = clientEntry(
  import.meta.url,
  function PageTitle(handle: Handle<{ title: string }>) {
    return () => (
      <div
        mix={[
          css({
            "--title-spread": "0%",
            alignItems: "center",
            background: "var(--color-black)",
            display: "grid",
            height: "200px",
            overflow: "hidden",
            placeItems: "center",
            position: "relative",
            "@supports ((animation-timeline: view()) and (animation-range: exit 0% exit 100%))":
              {
                viewTimelineName: "--page-title-stage",
                viewTimelineAxis: "block",
                viewTimelineInset: "0px",
              },
            "@media (min-width: 810px)": { height: "360px" },
            "@media (min-width: 1400px)": { height: "400px" },
            "@media (min-width: 1640px)": { height: "480px" },
            "@media (min-width: 2000px)": { height: "540px" },
          }),
          ref((element, signal) => {
            if (globalThis.CSS?.supports?.(SUPPORTS_VIEW_TIMELINE)) return;

            let animationFrame = 0;
            let motionPreference = window.matchMedia(
              "(prefers-reduced-motion: reduce)",
            );

            function updateSpread() {
              animationFrame = 0;
              if (motionPreference.matches) {
                element.style.setProperty("--title-spread", "0%");
                return;
              }

              let progress = Math.min(
                Math.max(
                  -element.getBoundingClientRect().top / element.offsetHeight,
                  0,
                ),
                1,
              );
              element.style.setProperty(
                "--title-spread",
                `${Math.round(progress * 80)}%`,
              );
            }

            function requestUpdate() {
              if (!animationFrame) {
                animationFrame = requestAnimationFrame(updateSpread);
              }
            }

            updateSpread();
            let listenerOptions = { passive: true, signal };
            window.addEventListener("scroll", requestUpdate, listenerOptions);
            window.addEventListener("resize", requestUpdate, listenerOptions);
            motionPreference.addEventListener("change", requestUpdate, {
              signal,
            });
            signal.addEventListener("abort", () => {
              if (animationFrame) cancelAnimationFrame(animationFrame);
            });
          }),
        ]}
      >
        <div
          mix={css({
            fontFamily: "var(--font-title)",
            fontSize: "1.5rem",
            fontWeight: 900,
            isolation: "isolate",
            letterSpacing: "-0.23em",
            lineHeight: 0.8,
            position: "relative",
            textAlign: "center",
            textTransform: "uppercase",
            userSelect: "none",
            whiteSpace: "nowrap",
            width: "100%",
            "& h1, & span": {
              background: "var(--color-black)",
              inset: 0,
              margin: 0,
              position: "absolute",
            },
            "& span": {
              transform:
                "translateY(calc(var(--title-spread) * var(--spread-factor)))",
            },
            "& h1": {
              color: "var(--color-white)",
              fontSize: "inherit",
              fontWeight: "inherit",
              position: "relative",
              userSelect: "text",
              zIndex: 50,
            },
            "@media (prefers-reduced-motion: no-preference)": {
              "@supports ((animation-timeline: view()) and (animation-range: exit 0% exit 100%))":
                {
                  "& span": {
                    animationName: "page-title-spread",
                    animationTimingFunction: "linear",
                    animationFillMode: "both",
                    animationTimeline: "--page-title-stage",
                    animationRange: "exit 0% exit 100%",
                  },
                },
            },
            "@media (min-width: 810px)": { fontSize: "3rem" },
            "@media (min-width: 1400px)": { fontSize: "4.5rem" },
            "@media (prefers-reduced-motion: reduce)": {
              "& span": { transform: "none !important" },
            },
          })}
        >
          <h1>{handle.props.title}</h1>
          <span
            aria-hidden="true"
            style={{
              "--spread-factor": 1,
              color: "var(--color-pink-brand)",
              zIndex: 40,
            }}
          >
            {handle.props.title}
          </span>
          <span
            aria-hidden="true"
            style={{
              "--spread-factor": 2,
              color: "var(--color-red-brand)",
            }}
          >
            {handle.props.title}
          </span>
          <span
            aria-hidden="true"
            style={{
              "--spread-factor": -1,
              color: "var(--color-yellow-brand)",
              zIndex: 30,
            }}
          >
            {handle.props.title}
          </span>
          <span
            aria-hidden="true"
            style={{
              "--spread-factor": -2,
              color: "var(--color-green-brand)",
              zIndex: 20,
            }}
          >
            {handle.props.title}
          </span>
          <span
            aria-hidden="true"
            style={{
              "--spread-factor": -3,
              color: "var(--color-blue-brand)",
              zIndex: 10,
            }}
          >
            {handle.props.title}
          </span>
        </div>
      </div>
    );
  },
);
