/**
 * MATHAPP LATEX SANITIZER & SELF-HEALING ENGINE
 * Tự động chuẩn hóa cú pháp LaTeX, phát hiện lỗi MathJax sau render (mjx-merror)
 * và tự sửa trực tiếp để người dùng không bao giờ gặp thông báo lỗi đỏ.
 */
(function (root) {
  function repairLatexSyntax(rawText) {
    let text = String(rawText || '')
      .replace(/[\u200B-\u200D\uFEFF]/g, '')
      .replace(/\u00A0/g, ' ')
      .replace(/\t(o|ext|ag|heta|imes|au|an|riangle|op|ilde)\b/g, '\\t$1')
      .replace(/\f(rac|orall)\b/g, '\\f$1')
      .replace(/\r(ight|ho|angle)\b/g, '\\r$1')
      .replace(/\x08(egin|eta|inom|igcup|igcap|ar|mod|oxed)\b/g, '\\b$1')
      .replace(/(?<![a-zA-Z\\])fty\b/g, '\\infty')
      .replace(/\\\\([\[\]()])/g, '\\$1')
      .replace(/\\\$/g, '$')
      .replace(/\\begin\{align\*?\}/g, '\\begin{aligned}')
      .replace(/\\end\{align\*?\}/g, '\\end{aligned}');

    // Bọc đối số cho _\frac{...}{...} hoặc ^\sqrt{...} tránh "Missing open brace for subscript"
    text = text.replace(/([_^])(\\(?:frac|dfrac|tfrac|binom)\{[^{}]*\}\{[^{}]*\}|\\sqrt(?:\[[^\[\]]*\])?\{[^{}]*\})/g, '$1{$2}');
    // Tránh Double subscript / Double superscript (a_i_j, x^2^3)
    text = text.replace(/([A-Za-z0-9\)\}])_([A-Za-z0-9])_([A-Za-z0-9])/g, '$1_{$2_$3}');
    text = text.replace(/([A-Za-z0-9\)\}])\^([A-Za-z0-9])\^([A-Za-z0-9])/g, '$1^{$2^$3}');
    return text;
  }

  function balanceMathBraces(expr) {
    let depth = 0;
    for (let i = 0; i < expr.length; i++) {
      if (expr[i] === '\\' && (expr[i + 1] === '{' || expr[i + 1] === '}')) { i++; continue; }
      if (expr[i] === '{') depth++;
      else if (expr[i] === '}') depth--;
    }
    if (depth > 0) {
      const closingMatch = expr.match(/(\$\$|\\\]|\\\)|\$)$/);
      if (closingMatch) {
        const idx = expr.length - closingMatch[1].length;
        return expr.slice(0, idx) + '}'.repeat(depth) + closingMatch[1];
      }
      return expr + '}'.repeat(depth);
    }
    return expr;
  }

  function balanceUnpairedDollars(input) {
    const displayPlaceholders = [];
    let s = String(input || '').replace(/\$\$[\s\S]*?\$\$/g, m => {
      displayPlaceholders.push(m);
      return `\uE200${displayPlaceholders.length - 1}\uE201`;
    });
    const singleDollars = s.match(/(?<!\\)\$/g) || [];
    if (singleDollars.length % 2 !== 0) {
      s += ' $';
    }
    return s.replace(/\uE200(\d+)\uE201/g, (_, idx) => displayPlaceholders[Number(idx)] || '');
  }

  function healFailedTexExpression(tex, isDisplay = false) {
    let fixed = repairLatexSyntax(tex)
      .replace(/(?<![a-zA-Z\\])(sum|prod|lim|limsup|liminf)(_\{[^{}]+\}|_[A-Za-z0-9]+(?:\^\{[^{}]+\}|\^[A-Za-z0-9]+)?)/g, '\\$1$2')
      .replace(/(?<![a-zA-Z\\])sqrt\(([^()\n]+)\)/g, '\\sqrt{$1}')
      .replace(/(?<![a-zA-Z\\])sqrt\{([^{}\n]+)\}/g, '\\sqrt{$1}')
      .replace(/\\(tg|cotg|arctg|arcctg)\b/g, (_, m) => ({
        tg: '\\tan',
        cotg: '\\cot',
        arctg: '\\arctan',
        arcctg: '\\operatorname{arcctg}'
      }[m] || m))
      .replace(/\\coloneqq\b/g, ':=')
      .replace(/\\leqslant\b/g, '\\le')
      .replace(/\\geqslant\b/g, '\\ge')
      .replace(/\\varnothing\b/g, '\\emptyset')
      .replace(/\\llbracket\b/g, '[')
      .replace(/\\rrbracket\b/g, ']')
      .replace(/≥/g, '\\ge ')
      .replace(/≤/g, '\\le ')
      .replace(/≠/g, '\\ne ')
      .replace(/→/g, '\\to ')
      .replace(/⇒/g, '\\Rightarrow ')
      .replace(/⇔/g, '\\Leftrightarrow ');

    // MathJax không cho phép \tag trong inline math hoặc trong aligned
    if (!isDisplay) {
      fixed = fixed.replace(/\\tag\*?\{([^{}]*)\}/g, '\\text{ ($1)}');
    } else {
      fixed = fixed.replace(
        /\\begin\{(aligned\*?|alignedat\*?)\}([\s\S]*?)\\end\{\1\}/g,
        (_, env, body) => `\\begin{${env}}${body.replace(/\\tag\*?\{([^{}]*)\}/g, (_, lbl) => `\\qquad\\text{(${lbl})}`)}\\end{${env}}`
      );
    }

    // Nếu không nằm trong môi trường căn lề/ma trận mà có '&' lạc, escape thành \&
    if (!/\\begin\{(?:aligned|alignedat|cases|array|matrix|pmatrix|bmatrix|vmatrix|gathered|split)/i.test(fixed)) {
      fixed = fixed.replace(/(?<!\\)&/g, '\\&');
    }

    // Cân bằng \left và \right
    const leftCount = (fixed.match(/\\left(?![a-zA-Z])/g) || []).length;
    const rightCount = (fixed.match(/\\right(?![a-zA-Z])/g) || []).length;
    if (leftCount > rightCount) fixed += ' \\right.'.repeat(leftCount - rightCount);
    else if (rightCount > leftCount) fixed = '\\left. '.repeat(rightCount - leftCount) + fixed;

    // Cân bằng dấu { }
    fixed = balanceMathBraces(fixed);
    return fixed.trim();
  }

  function extractOriginalTex(mjxContainer) {
    const ann = mjxContainer.querySelector?.('mjx-assistive-mml annotation[encoding="application/x-tex"]');
    if (ann?.textContent) return ann.textContent.trim();
    const errNode = mjxContainer.querySelector?.('mjx-merror, .mjx-error');
    const titleTex = errNode?.getAttribute?.('data-tex') || mjxContainer.getAttribute?.('data-tex');
    if (titleTex) return titleTex.trim();
    return '';
  }

  function fallbackReadableMath(mjxContainer, rawTex) {
    const span = mjxContainer.ownerDocument.createElement('span');
    span.className = 'math-fallback-readable';
    span.textContent = rawTex || (mjxContainer.textContent || '').replace(/\s+/g, ' ').trim();
    mjxContainer.replaceWith(span);
  }

  async function healMathJaxErrorsInElements(elements, rawTypesetPromise) {
    const list = (Array.isArray(elements) ? elements : [elements]).filter(el => el && el.querySelectorAll);
    if (!list.length || typeof rawTypesetPromise !== 'function') return;

    const toRetypeset = [];
    for (const container of list) {
      const brokenContainers = [...container.querySelectorAll('mjx-container')].filter(mjx =>
        mjx.querySelector('mjx-merror, .mjx-error')
      );
      for (const mjx of brokenContainers) {
        const rawTex = extractOriginalTex(mjx);
        const alreadyHealed = mjx.parentElement?.classList?.contains('math-self-healed');
        if (!rawTex || alreadyHealed) {
          fallbackReadableMath(mjx, rawTex);
          continue;
        }
        const isDisplay = mjx.getAttribute('display') === 'true';
        const healedTex = healFailedTexExpression(rawTex, isDisplay);
        if (!healedTex || healedTex === rawTex) {
          fallbackReadableMath(mjx, rawTex);
          continue;
        }
        const wrapper = mjx.ownerDocument.createElement('span');
        wrapper.className = 'math-self-healed';
        wrapper.textContent = isDisplay ? `$$${healedTex}$$` : `$${healedTex}$`;
        mjx.replaceWith(wrapper);
        toRetypeset.push(wrapper);
      }
    }

    if (toRetypeset.length) {
      try {
        await rawTypesetPromise(toRetypeset);
        for (const node of toRetypeset) {
          const stillBroken = node.querySelector?.('mjx-merror, .mjx-error');
          if (stillBroken) {
            const mjx = stillBroken.closest('mjx-container');
            const tex = mjx ? extractOriginalTex(mjx) : node.textContent;
            if (mjx) fallbackReadableMath(mjx, tex);
          }
        }
      } catch {
        // Nếu vẫn không thể typeset, chuyển sang văn bản dễ đọc
        for (const node of toRetypeset) {
          node.classList.remove('math-self-healed');
        }
      }
    }
  }

  function installMathJaxSelfHealer(MathJaxInstance) {
    if (!MathJaxInstance || typeof MathJaxInstance.typesetPromise !== 'function' || MathJaxInstance.__selfHealerInstalled) {
      return;
    }
    const originalTypesetPromise = MathJaxInstance.typesetPromise.bind(MathJaxInstance);
    MathJaxInstance.__selfHealerInstalled = true;
    MathJaxInstance.typesetPromise = async function (elements) {
      const result = await originalTypesetPromise(elements);
      if (elements) {
        await healMathJaxErrorsInElements(elements, originalTypesetPromise);
      }
      return result;
    };
  }

  root.MathAppLatex = {
    repairLatexSyntax,
    balanceMathBraces,
    balanceUnpairedDollars,
    healFailedTexExpression,
    healMathJaxErrorsInElements,
    installMathJaxSelfHealer
  };
})(typeof window !== 'undefined' ? window : globalThis);
