import { bench, run, summary } from "mitata";
import { DocLayoutService } from "../src";

const service = new DocLayoutService();

await service.initialize();

const imgFile = Bun.file(import.meta.dir + "/../assets/paper-1.png");

const fileBuffer = await imgFile.arrayBuffer();

summary(() => {
  bench(
    "layout analysis infer",
    async () => await service.analyze(fileBuffer),
  );
});

run().then((_) => {
  service.destroy();
});
