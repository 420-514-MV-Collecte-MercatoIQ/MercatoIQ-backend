import { Module } from "@nestjs/common";
import { MongooseModule } from "@nestjs/mongoose";
import { PipelineService } from "./pipeline.service";
import {
  PipelineLog,
  PipelineLogSchema,
} from "./schemas/pipeline-log.schema";

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: PipelineLog.name, schema: PipelineLogSchema },
    ]),
  ],
  providers: [PipelineService],
  exports: [PipelineService, MongooseModule],
})
export class PipelineModule {}
