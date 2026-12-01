type IconProps = { className?: string | undefined }

export function IconIncluded(props: IconProps) {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden className={props.className}>
      <rect width={16} height={16} rx={8} className="fill-chart-2" />
      <path
        d="M4 8.69444L6.66667 11.3611L12 5.13889"
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
        className="stroke-primary-foreground"
      />
    </svg>
  )
}

export function IconHelp(props: IconProps) {
  return (
    <svg viewBox="0 0 16 16" fill="none" aria-hidden className={props.className}>
      <path
        d="M5.5625 5.22268C5.70988 4.6377 6.06583 4.1267 6.56345 3.78569C7.06107 3.44469 7.66611 3.29717 8.26484 3.37086C8.86357 3.44455 9.41478 3.73438 9.81486 4.18587C10.2149 4.63736 10.4364 5.21943 10.4375 5.82268C10.4375 7.47268 7.9625 7.99768 7.9625 9.42268M7.9625 12.5727V12.6477"
        stroke="currentColor"
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}
