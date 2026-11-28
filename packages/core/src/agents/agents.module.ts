import { Module, type DynamicModule, type ModuleMetadata, type Provider, type Type } from '@nestjs/common';
import { CqrsModule } from '@nestjs/cqrs';
import { CatalogReadModule } from '../catalog';
import { CostsReadModule } from '../costs';
import { PathsModule } from '../paths';
import { ProvidersModule } from '../providers';
import { RedactionModule } from '../redaction';
import { ClaudeCodeAdapter } from './adapters/claude-code.adapter';
import { LiveClaudeAdapter } from './adapters/live-claude.adapter';
import { MastraAgentFactory } from './adapters/mastra-agent.factory';
import { MockClaudeAdapter } from './adapters/mock-claude.adapter';
import { AgentsService } from './agents.service';
import { AgentCallContextResolver } from './call/agent-call-context';
import { AgentModelSelector } from './call/agent-model-selector';
import { ASSET_PURPOSE_WRITER_PORT } from './asset-purpose-writer/asset-purpose-writer.definition';
import { AssetPurposeWriterClaudeCodeClient } from './asset-purpose-writer/asset-purpose-writer-claude-code.client';
import { AssetPurposeWriterModelClient } from './asset-purpose-writer/asset-purpose-writer-model.client';
import { AssetPurposeWriterService } from './asset-purpose-writer/asset-purpose-writer.service';
import { UrlBriefingWriterClaudeCodeClient, UrlBriefingWriterModelClient } from './url-briefing-writer/url-briefing-writer.clients';
import { URL_BRIEFING_WRITER_PORT } from './url-briefing-writer/url-briefing-writer.prompt';
import { UrlBriefingWriterService } from './url-briefing-writer/url-briefing-writer.service';
import { REFERENCE_ANALYST_PORT } from './reference-analyst/reference-analyst.definition';
import { ReferenceAnalystClaudeCodeClient } from './reference-analyst/reference-analyst-claude-code.client';
import { ReferenceAnalystModelClient } from './reference-analyst/reference-analyst-model.client';
import { ReferenceAnalystService } from './reference-analyst/reference-analyst.service';
import { OutputScanner } from './safety/output-scanner';
import { AGENT_TOOL_SET_PROVIDER, AgentToolSetResolver, NoAgentToolSetProvider, type AgentToolSetProvider } from './tooling/agent-tool-set';

export interface AgentsModuleOptions {
  /**
   * R1-13 tool provider for the role allowlists, with the modules it needs. Absent: no tools, so
   * mock calls still run and live calls of roles that have tools fail `tools-unavailable`.
   */
  readonly toolSet?: {
    readonly imports?: ModuleMetadata['imports'];
    readonly useClass: Type<AgentToolSetProvider>;
  };
}

/**
 * The five agents of topology v1 (R1-12) as NestJS providers on Mastra. Exports `AgentsService`,
 * which the engine binds as C7 `AgentsPort`, and `REFERENCE_ANALYST_PORT`, the run-less
 * `ReferenceAnalystPort` the watcher's asset-jobs step calls (guided-creation spec section 4). No Mastra instance, storage, memory, workflow or
 * HTTP route is created: each call builds a standalone Mastra `Agent`. The composition root
 * registers `CqrsModule.forRoot()` (catalog queries resolve the bound model versions). It imports
 * only the read-only catalog and cost modules, so the watcher can host it (ADR 0003).
 */
@Module({})
export class AgentsModule {
  static register(options: AgentsModuleOptions = {}): DynamicModule {
    const toolSetProvider: Provider = {
      provide: AGENT_TOOL_SET_PROVIDER,
      useClass: options.toolSet?.useClass ?? NoAgentToolSetProvider,
    };
    return {
      module: AgentsModule,
      imports: [CqrsModule, CatalogReadModule, PathsModule, ProvidersModule, CostsReadModule, RedactionModule, ...(options.toolSet?.imports ?? [])],
      providers: [
        toolSetProvider,
        AgentToolSetResolver,
        AgentModelSelector,
        AgentCallContextResolver,
        OutputScanner,
        MockClaudeAdapter,
        MastraAgentFactory,
        LiveClaudeAdapter,
        ClaudeCodeAdapter,
        AgentsService,
        ReferenceAnalystModelClient,
        ReferenceAnalystClaudeCodeClient,
        ReferenceAnalystService,
        { provide: REFERENCE_ANALYST_PORT, useExisting: ReferenceAnalystService },
        AssetPurposeWriterModelClient,
        AssetPurposeWriterClaudeCodeClient,
        AssetPurposeWriterService,
        { provide: ASSET_PURPOSE_WRITER_PORT, useExisting: AssetPurposeWriterService },
        UrlBriefingWriterModelClient,
        UrlBriefingWriterClaudeCodeClient,
        UrlBriefingWriterService,
        { provide: URL_BRIEFING_WRITER_PORT, useExisting: UrlBriefingWriterService },
      ],
      exports: [AgentsService, ReferenceAnalystService, REFERENCE_ANALYST_PORT, AssetPurposeWriterService, ASSET_PURPOSE_WRITER_PORT, UrlBriefingWriterService, URL_BRIEFING_WRITER_PORT],
    };
  }
}
