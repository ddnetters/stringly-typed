import * as core from '@actions/core';
import * as fs from 'fs';
import * as path from 'path';
import { glob } from 'glob';
import { validateCodebaseStrings, validateCodebaseStringsAsync } from './validator';
import { ValidatorInput, ValidatorOutput } from './types';
import { formatPRComment } from './comment-formatter';
import { postOrUpdateComment } from './pr-commenter';

async function run(): Promise<void> {
  try {
    const filesPattern = core.getInput('files') || '**/*.{js,ts,md,json}';
    const checker = core.getInput('checker') as 'char_count' | 'custom' | 'brand_style';
    const styleGuideFile = core.getInput('style-guide-file');
    const decider = core.getInput('decider') as 'threshold' | 'noCritical' | 'custom';

    let checkerOptions: Record<string, unknown>;
    try {
      checkerOptions = JSON.parse(core.getInput('checker-options') || '{}');
    } catch (error) {
      throw new Error(`Invalid JSON in checker-options: ${error instanceof Error ? error.message : 'unknown error'}`, { cause: error });
    }

    let deciderOptions: Record<string, unknown>;
    try {
      deciderOptions = JSON.parse(core.getInput('decider-options') || '{}');
    } catch (error) {
      throw new Error(`Invalid JSON in decider-options: ${error instanceof Error ? error.message : 'unknown error'}`, { cause: error });
    }

    const commentMode = core.getInput('comment') || 'on-failure';

    // Load style guide from file if provided
    if (styleGuideFile) {
      if (checker === 'brand_style') {
        const styleGuidePath = path.resolve(styleGuideFile);
        if (fs.existsSync(styleGuidePath)) {
          const styleGuideContent = fs.readFileSync(styleGuidePath, 'utf8');
          checkerOptions.styleGuide = styleGuideContent;
          core.info(`📖 Loaded style guide from ${styleGuideFile}`);
        } else {
          throw new Error(`Style guide file not found: ${styleGuideFile}`);
        }
      } else {
        core.warning(`style-guide-file provided but checker is '${checker}', not 'brand_style'. File will be ignored.`);
      }
    }

    const filePaths = await glob(filesPattern);
    const files = filePaths.map((filePath: string) => ({
      path: filePath,
      content: fs.readFileSync(path.resolve(filePath), 'utf8')
    }));

    const input: ValidatorInput = {
      files,
      checker,
      checkerOptions,
      decider,
      deciderOptions
    };

    // Use async validator for brand_style checker
    let result: ValidatorOutput;
    if (checker === 'brand_style') {
      result = await validateCodebaseStringsAsync(input);
    } else {
      result = validateCodebaseStrings(input);
    }

    core.setOutput('results', JSON.stringify(result.results));
    core.setOutput('summary', JSON.stringify(result.summary));
    core.setOutput('pass', result.summary.pass.toString());

    // Post PR comment if configured
    if (commentMode !== 'never') {
      const shouldComment = commentMode === 'always' || (commentMode === 'on-failure' && !result.summary.pass);
      if (shouldComment) {
        const commentBody = formatPRComment(result);
        await postOrUpdateComment(commentBody);
      }
    }

    if (result.results.length > 0) {
      core.info(`📊 Processed ${result.results.length} strings`);
      const validCount = result.results.filter(r => r.valid).length;
      core.info(`✅ ${validCount} valid, ❌ ${result.results.length - validCount} invalid`);
    }

    if (result.summary.pass) {
      core.info(`✅ Validation passed: ${result.summary.reason}`);
    } else {
      const failedResults = result.results.filter(r => !r.valid);
      if (failedResults.length > 0) {
        core.info('');
        core.info('Failed strings:');
        for (const failed of failedResults) {
          core.info(`  ${failed.file}:${failed.line}`);
          core.info(`    String: "${failed.content}"`);
          core.info(`    Reason: ${failed.message}`);
        }
        core.info('');
      }
      core.setFailed(`❌ Validation failed: ${result.summary.reason}`);
    }

  } catch (error) {
    core.setFailed(`Action failed: ${error instanceof Error ? error.message : 'Unknown error'}`);
  }
}

export { run };