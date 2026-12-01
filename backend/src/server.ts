import "dotenv/config";

async function main() {
  const { app } = await import("./app");
  const port = Number(process.env.PORT) || 4000;
  app.listen(port, () => console.log(`API on http://localhost:${port}`));
}

main();