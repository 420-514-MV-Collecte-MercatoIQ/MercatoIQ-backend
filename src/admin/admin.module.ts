import { Module } from "@nestjs/common";
import { PipelineModule } from "../pipeline/pipeline.module";
import { AdminController } from "./admin.controller";

@Module({
  imports: [PipelineModule],
  controllers: [AdminController],
})
export class AdminModule {}
