/// <reference types='bun-types' />
import { DocLayoutService } from "../src/processor/doclayout.service.js";

// Clear the model cache
const service = new DocLayoutService();
service.clearModelCache();
