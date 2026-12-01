export const STACK_CONTENT = {
  sliderLabel: "Your AI stack: arrow keys pick a layer, Enter swaps it",
  diagramLabel:
    "Your AI stack: integrations, harness, machines and inference, from top to bottom. Click a layer to swap it.",
  layers: [
    {
      n: "01",
      name: "Integrations",
      description: "connect agents to 350+ apps or ones you own.",
      opts: ["apps", "your own apps", "350+ apps"],
    },
    {
      n: "02",
      name: "Harness",
      description: "runs agents with your instructions, model and permissions.",
      opts: ["instructions", "model", "permissions"],
    },
    {
      n: "03",
      name: "Machines",
      description:
        "ren managed compute that scales with your company, or self-host it in your VPC.",
      opts: ["Ren's standard machine", "your own"],
    },
    {
      n: "04",
      name: "Inference",
      description:
        "Bring your existing AI subscriptions, tokens or buy from Ren credits.",
      opts: ["Anthropic", "OpenAI", "Google"],
    },
  ],
};
