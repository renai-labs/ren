import type { PointerEvent, ReactNode } from "react"
import { apps, automations, drive, spaces, tasks } from "../lib/page-layout.js"

const easing = "cubic-bezier(.37,0,.2,1)"

function outline(children: ReactNode, play: (svg: SVGSVGElement) => void) {
  function Icon() {
    return (
      <svg
        aria-hidden
        data-outline=""
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        overflow="visible"
      >
        {children}
      </svg>
    )
  }
  return {
    icon: Icon,
    onPointerEnter(event: PointerEvent<HTMLElement>) {
      if (event.pointerType === "touch" || matchMedia("(prefers-reduced-motion: reduce)").matches) return
      const svg = event.currentTarget.querySelector("svg")
      if (!svg) return
      for (const animation of svg.getAnimations({ subtree: true })) animation.cancel()
      play(svg)
    },
  }
}

function trace(svg: SVGSVGElement, duration: number, stagger: number) {
  for (const [index, part] of svg.querySelectorAll("path").entries()) {
    part.animate(
      { strokeDasharray: ["1 .75", "1 .75"], strokeDashoffset: [0, 1.75] },
      { duration, delay: index * stagger, easing },
    )
  }
}

const tiles = [
  { x: 3.75, y: 3.75, shift: "-1px, -1px" },
  { x: 13.5, y: 3.75, shift: "1px, -1px" },
  { x: 13.5, y: 13.5, shift: "1px, 1px" },
  { x: 3.75, y: 13.5, shift: "-1px, 1px" },
]

export const sidebarIcons = {
  "/": outline(
    <>
      <path d="M18 14v4.75A2.25 2.25 0 0 1 15.75 21H5.25A2.25 2.25 0 0 1 3 18.75V8.25A2.25 2.25 0 0 1 5.25 6H10" />
      <path
        data-ink=""
        pathLength="1"
        opacity="0"
        strokeWidth="1"
        strokeDasharray="1 1"
        d="M5.8 17.8q2-4 2.4-1.3t2.4-.5l2 .3"
      />
      <path
        data-pen=""
        d="m16.862 4.487 1.687-1.688a1.875 1.875 0 1 1 2.652 2.652L10.582 16.07a4.5 4.5 0 0 1-1.897 1.13L6 18l.8-2.685a4.5 4.5 0 0 1 1.13-1.897l8.932-8.931Zm0 0L19.5 7.125"
      />
    </>,
    (svg) => {
      svg.querySelector("[data-pen]")?.animate(
        {
          transformOrigin: ["6px 18px", "6px 18px"],
          transform: [
            "none",
            "translateY(-1px) rotate(-11deg)",
            "translate(1px, -2px) rotate(-15deg)",
            "translate(2px, -.5px) rotate(-20deg)",
            "translate(4px, -2px) rotate(-24deg)",
            "translate(6px, -1.7px) rotate(-24deg)",
            "translate(4px, -3px) rotate(-16deg)",
            "none",
          ],
        },
        { duration: 810, easing },
      )
      svg.querySelector("[data-ink]")?.animate(
        [
          { opacity: 0, strokeDashoffset: 1, offset: 0.18 },
          { opacity: 1, strokeDashoffset: 1, offset: 0.22 },
          { opacity: 1, strokeDashoffset: 0, offset: 0.52 },
          { opacity: 0, strokeDashoffset: 0, offset: 0.85 },
        ],
        810,
      )
    },
  ),
  [tasks.to]: outline(
    <>
      <rect x="3.75" y="4.5" width="16.5" height="3.75" rx="1.875" />
      <path d="M3.75 12h16.5" />
      <path d="M3.75 15.75h16.5" />
      <path d="M3.75 19.5h16.5" />
    </>,
    (svg) => {
      for (const [index, line] of [...svg.children].entries()) {
        line.animate(
          { transform: ["none", "translateY(-2.6px)", "translateY(.6px)", "none"] },
          { duration: 440, delay: index * 70, easing },
        )
      }
    },
  ),
  [automations.to]: outline(
    <path pathLength="1" d="m3.75 13.5 10.5-11.25L12 10.5h8.25L9.75 21.75 12 13.5H3.75Z" />,
    (svg) => trace(svg, 630, 0),
  ),
  [drive.to]: outline(
    <g>
      <path d="M2.25 15V6A2.25 2.25 0 0 1 4.5 3.75h5.38a1.5 1.5 0 0 1 1.06.44l2.12 2.12a1.5 1.5 0 0 0 1.06.44h5.38A2.25 2.25 0 0 1 21.75 9v6" />
      <g data-file="" opacity="0">
        <rect
          x="6.5"
          y="5.75"
          width="11"
          height="9"
          rx="1.4"
          className="fill-sidebar group-data-active/menu-button:fill-sidebar-accent"
        />
        <path d="M9.5 8.6h5" strokeWidth="1" />
      </g>
      <rect
        data-flap=""
        x="2.25"
        y="9.75"
        width="19.5"
        height="10.5"
        rx="2.25"
        className="fill-sidebar group-data-active/menu-button:fill-sidebar-accent"
      />
    </g>,
    (svg) => {
      svg.querySelector("[data-flap]")?.animate(
        {
          transformOrigin: ["12px 20.25px", "12px 20.25px"],
          transform: ["none", "scale(1.1,.72)", "scale(1.1,.72)", "none"],
        },
        { duration: 710, easing },
      )
      svg.querySelector("[data-file]")?.animate(
        {
          opacity: [0, 1, 1, 0],
          transformOrigin: ["center", "center"],
          transform: ["translate(1px,-8px) rotate(16deg)", "translateY(-4px)", "translateY(5px)", "translateY(6px)"],
        },
        { duration: 470, delay: 80, easing },
      )
      svg
        .querySelector("g")
        ?.animate(
          { transform: ["none", "translateY(1.6px)", "translateY(-.4px)", "none"] },
          { duration: 320, delay: 360, easing },
        )
    },
  ),
  [apps.to]: outline(
    tiles.map((tile) => <rect key={tile.shift} x={tile.x} y={tile.y} width="6.75" height="6.75" rx="2.25" />),
    (svg) => {
      for (const [index, tile] of tiles.entries()) {
        const center = `${tile.x + 3.375}px ${tile.y + 3.375}px`
        svg.children[index]?.animate(
          {
            transformOrigin: [center, center],
            transform: ["none", `translate(${tile.shift}) rotate(48deg)`, "rotate(-6deg)", "none"],
          },
          { duration: 500, delay: index * 55, easing },
        )
      }
    },
  ),
  [spaces.to]: outline(
    <>
      <path pathLength="1" d="M12 12.75v9" />
      <path pathLength="1" d="M3 7.5v9l9 5.25" />
      <path pathLength="1" d="M21 7.5v9l-9 5.25" />
      <path pathLength="1" d="M12 2.25 21 7.5 12 12.75 3 7.5Z" />
    </>,
    (svg) => trace(svg, 460, 76),
  ),
}
