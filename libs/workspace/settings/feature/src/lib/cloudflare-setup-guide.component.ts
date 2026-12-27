import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { TranslateModule } from '@ngx-translate/core';

@Component({
    selector: 'app-cloudflare-setup-guide',
    imports: [TranslateModule],
    changeDetection: ChangeDetectionStrategy.OnPush,
    template: `
        <section
            aria-labelledby="cloudflare-guided-title"
            data-test-id="cloudflare-guided-setup"
        >
            <h3 id="cloudflare-guided-title">
                {{ 'HOSTED_SERVER.GUIDED_TITLE' | translate }}
            </h3>
            @if (managed()) {
                <p>{{ 'HOSTED_SERVER.GUIDED_INTRO' | translate }}</p>
            }
            <ol>
                <li>
                    {{ 'HOSTED_SERVER.GUIDED_ACCESS' | translate }}
                    <a
                        href="https://dash.cloudflare.com/"
                        target="_blank"
                        rel="noopener noreferrer"
                        >{{ 'HOSTED_SERVER.GUIDED_DASHBOARD' | translate }}</a
                    >
                    <a
                        href="https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/self-hosted-public-app/"
                        target="_blank"
                        rel="noopener noreferrer"
                        >{{ 'HOSTED_SERVER.GUIDED_ACCESS_DOC' | translate }}</a
                    >
                </li>
                <li>
                    {{ 'HOSTED_SERVER.GUIDED_TUNNEL' | translate }}
                    <code>{{ localOrigin }}</code>.
                    <a
                        href="https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/get-started/create-remote-tunnel/"
                        target="_blank"
                        rel="noopener noreferrer"
                        >{{ 'HOSTED_SERVER.GUIDED_TUNNEL_DOC' | translate }}</a
                    >
                </li>
                <li>
                    {{
                        (managed()
                            ? 'HOSTED_SERVER.GUIDED_VALUES'
                            : 'HOSTED_SERVER.GUIDED_EXTERNAL'
                        ) | translate
                    }}
                </li>
            </ol>
            @if (managed()) {
                <p>{{ 'HOSTED_SERVER.GUIDED_LIMITATION' | translate }}</p>
            }
        </section>
    `,
    styles: `
        :host {
            display: block;
        }
        section {
            display: grid;
            gap: 8px;
            overflow-wrap: anywhere;
        }
        h3,
        p,
        ol {
            margin: 0;
        }
        ol {
            padding-inline-start: 22px;
            display: grid;
            gap: 10px;
        }
        a {
            display: inline-block;
            margin-inline-end: 8px;
            text-underline-offset: 3px;
        }
        h3 {
            font-size: 1rem;
        }
    `,
})
export class CloudflareSetupGuideComponent {
    readonly managed = input(true);
    protected readonly localOrigin = 'http://127.0.0.1:4335';
}
