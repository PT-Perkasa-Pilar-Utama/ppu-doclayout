import { DocLayoutService } from "../src";
// import { DocLayoutService } from "ppu-doclayout";

const service = new DocLayoutService({
  debugging: {
    verbose: true,
    debug: true,
  },
});
await service.initialize();

const imagePath = import.meta.dir + "/../assets/paper-1.png";
const imgFile = Bun.file(imagePath);
const fileBuffer = await imgFile.arrayBuffer();

const startTime = Date.now();
const result = await service.analyze(fileBuffer);
const speed = Date.now() - startTime;

await service.destroy();

console.log(JSON.stringify(result, null, 2));
console.log(`\nDetected ${result.boxes.length} regions in ${speed} ms`);
