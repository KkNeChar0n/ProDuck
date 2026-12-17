import type { PrototypeValidation } from "../../contracts/prototype-validation";
import { validationIssues } from "../../contracts/validation-feedback";

export function ValidationReport({ report }: { report: PrototypeValidation }) {
  const issues = validationIssues(report);
  return (
    <>
      {!!issues.length && (
        <section aria-label="尚未自动确认的场景">
          <p>
            以下场景尚未自动确认，不代表原型一定有问题。你可以手动体验，确认无误后直接通过。
          </p>
          {issues.map((issue, index) => (
            <div key={index}>
              <strong>{issue.scene}</strong>
              <p>{issue.reason}</p>
              <p className="muted">手动确认：{issue.next}</p>
            </div>
          ))}
        </section>
      )}
      <details>
        <summary>查看全部检查场景</summary>
        {report.steps.map((step, index) => (
          <p key={index}>
            {step.status === "passed"
              ? "✓ 已确认"
              : step.status === "failed"
                ? "待确认"
                : "未检查"}{" "}
            · {step.label}
          </p>
        ))}
      </details>
      <details>
        <summary>技术详情（排查问题用） · 自动修复 {report.repairs} 轮</summary>
        {report.steps.map((step, index) => (
          <p key={index}>
            {step.label}：{step.detail}
          </p>
        ))}
        {report.errors.map((message, index) => (
          <p key={index}>{message}</p>
        ))}
        <small>{report.coverage}</small>
      </details>
    </>
  );
}
