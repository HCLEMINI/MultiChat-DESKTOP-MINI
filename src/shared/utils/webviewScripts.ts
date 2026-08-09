/**
 * Webview 注入脚本工具
 * 将原本内联在 WebviewCard 中的注入脚本抽取到此文件，方便维护和修改
 */

import type { ModelSelector } from '../config/selectors'

/**
 * 文件上传数据类型
 */
export interface FileUploadData {
  filePath: string
  fileName: string
  mimeType: string
  size: number
}

// ==================== 内部辅助函数：生成脚本片段 ====================

/**
 * 生成查找输入框的脚本片段
 */
function buildFindTextareaScript(selectors: ModelSelector): string {
  return `
    const textareaSelectors = ${JSON.stringify(selectors.textarea)};
    let textarea = null;

    function isElementVisible(el) {
      if (!el) return false;
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    }

    for (let attempt = 0; attempt < 20 && !textarea; attempt++) {
      for (const selector of textareaSelectors) {
        const candidates = document.querySelectorAll(selector);
        if (!candidates || candidates.length === 0) continue;

        let best = null;

        for (const el of candidates) {
          if (!isElementVisible(el)) continue;

          const isEditable =
            el.tagName === 'TEXTAREA' ||
            el.tagName === 'INPUT' ||
            el.getAttribute('contenteditable') === 'true' ||
            el.contentEditable === 'true';

          if (!isEditable) continue;

          best = el;

          const isLexical = el.getAttribute('data-lexical-editor') === 'true' || el.dataset?.lexicalEditor === 'true';
          if (isLexical) break;
        }

        if (best) {
          textarea = best;
          break;
        }
      }

      if (!textarea) {
        await new Promise(resolve => setTimeout(resolve, 150));
      }
    }

    if (!textarea) {
      return { success: false, error: '未找到输入框' };
    }
  `
}

/**
 * 生成处理 contenteditable 元素的脚本片段
 */
function buildContentEditableInputScript(messageText: string): string {
  return `
    if (textarea.contentEditable === 'true' || textarea.getAttribute('contenteditable') === 'true') {
      textarea.focus();

      const isProseMirror = textarea.classList && textarea.classList.contains('ProseMirror');
      const isLexical = textarea.getAttribute('data-lexical-editor') === 'true' || textarea.dataset?.lexicalEditor === 'true';
      const isSlate = textarea.getAttribute('data-slate-editor') === 'true' || textarea.dataset?.slateEditor === 'true';

      if (isSlate) {
        const expectedText = ${JSON.stringify(messageText)};
        function normalizeText(s) {
          return (s || '').replace(/\\u200B/g, '').trim();
        }

        let inserted = false;
        const expectedTrimmed = normalizeText(expectedText);
        function setSlateDomValue(textValue) {
          try {
            while (textarea.firstChild) {
              textarea.removeChild(textarea.firstChild);
            }
            const element = document.createElement('div');
            element.setAttribute('data-slate-node', 'element');
            const text = document.createElement('span');
            text.setAttribute('data-slate-node', 'text');
            const leaf = document.createElement('span');
            leaf.setAttribute('data-slate-leaf', 'true');
            const str = document.createElement('span');
            str.setAttribute('data-slate-string', 'true');
            str.textContent = textValue;
            leaf.appendChild(str);
            text.appendChild(leaf);
            element.appendChild(text);
            textarea.appendChild(element);
          } catch (e) {
            if (textarea.textContent !== undefined) {
              textarea.textContent = textValue;
            }
          }
        }

        function dispatchSlateValueEvents(textValue) {
          try {
            const beforeInputEvent = new InputEvent('beforeinput', {
              bubbles: true,
              cancelable: true,
              data: textValue,
              inputType: 'insertText'
            });
            textarea.dispatchEvent(beforeInputEvent);
          } catch (e) {}

          try {
            const inputEvent = new InputEvent('input', {
              bubbles: true,
              cancelable: true,
              data: textValue,
              inputType: 'insertText'
            });
            textarea.dispatchEvent(inputEvent);
          } catch (e) {
            textarea.dispatchEvent(new Event('input', { bubbles: true, cancelable: true }));
          }

          try {
            textarea.dispatchEvent(new CompositionEvent('compositionend', {
              bubbles: true,
              data: textValue
            }));
          } catch (e) {}

          textarea.dispatchEvent(new Event('change', { bubbles: true, cancelable: true }));
        }

        // 派发 paste 事件，让 Slate 的 paste handler 接管换行文本插入。
        // 根因：execCommand('insertText') 对含 \\n 的文本走浏览器默认 contentEditable
        // 行为，绕过 Slate 的 beforeinput/paste 拦截，破坏 Slate model 与 DOM 一致性，
        // 触发 "Cannot resolve a Slate node from DOM node"。派发 paste 事件走 Slate
        // 原生 paste 路径，Slate 会按 \\n 拆分并正确插入 block 节点。
        // 返回 true 表示事件已派发且被 Slate 拦截（preventDefault）。
        function dispatchPasteEvent(textValue) {
          try {
            const dt = new DataTransfer();
            dt.setData('text/plain', textValue);
            const pasteEvent = new ClipboardEvent('paste', {
              bubbles: true,
              cancelable: true,
              clipboardData: dt
            });
            const notPrevented = textarea.dispatchEvent(pasteEvent);
            // Slate 拦截 paste 会 preventDefault；未拦截说明 Slate 没接管
            return !notPrevented;
          } catch (e) {
            return false;
          }
        }

        for (let attempt = 0; attempt < 4 && !inserted; attempt++) {
          try {
            textarea.focus();
            if (textarea.click) textarea.click();
          } catch (e) {}

          await new Promise(resolve => setTimeout(resolve, 30));

          // 清空已有内容（不涉及 \\n，安全）
          if (document.execCommand) {
            try {
              document.execCommand('selectAll', false, null);
              document.execCommand('delete', false, null);
            } catch (e) {}
          }

          // 优先派发 paste 事件（Slate 能正确处理 \\n）
          const pasteHandled = dispatchPasteEvent(expectedText);

          // paste 未被接管时，退回 execCommand（单行可用，多行可能失败）
          let execOk = false;
          if (!pasteHandled && document.execCommand) {
            try {
              execOk = document.execCommand('insertText', false, expectedText);
            } catch (e) {}
          }

          // 都失败才手搓 DOM（兜底，可能触发 Slate 报错）
          if (!pasteHandled && !execOk) {
            setSlateDomValue(expectedText);
          }

          // paste 接管时不补发 insertText 事件（Slate 已自行处理），避免干扰
          if (!pasteHandled) {
            dispatchSlateValueEvents(expectedText);
          }

          await new Promise(resolve => setTimeout(resolve, 60));
          const currentText = normalizeText(textarea.innerText || textarea.textContent || '');
          inserted = expectedTrimmed ? currentText === expectedTrimmed : currentText === '';

          if (!inserted) {
            await new Promise(resolve => setTimeout(resolve, 140));
          }
        }

        textarea.blur();
        await new Promise(resolve => setTimeout(resolve, 10));
        textarea.focus();
      } else
      if (isLexical) {
        const expectedText = ${JSON.stringify(messageText)};

        try {
          const range = document.createRange();
          range.selectNodeContents(textarea);
          range.collapse(false);
          const selection = window.getSelection();
          selection.removeAllRanges();
          selection.addRange(range);
        } catch (e) {}

        function normalizeText(s) {
          return (s || '').replace(/\\u200B/g, '').trim();
        }

        const expectedTrimmed = normalizeText(expectedText);
        let inserted = false;

        for (let attempt = 0; attempt < 8 && !inserted; attempt++) {
          try {
            textarea.focus();
            if (textarea.click) textarea.click();
          } catch (e) {}

          await new Promise(resolve => setTimeout(resolve, 40));

          if (document.execCommand) {
            try {
              document.execCommand('selectAll', false, null);
              document.execCommand('insertText', false, expectedText);
            } catch (e) {}
          }

          textarea.dispatchEvent(new Event('input', { bubbles: true, cancelable: true }));
          textarea.dispatchEvent(new Event('change', { bubbles: true, cancelable: true }));

          await new Promise(resolve => setTimeout(resolve, 60));
          const currentText = normalizeText(textarea.textContent || textarea.innerText || '');
          inserted = expectedTrimmed ? currentText === expectedTrimmed : currentText === '';

          if (!inserted) {
            await new Promise(resolve => setTimeout(resolve, 120));
          }
        }

        if (!inserted && expectedTrimmed) {
          while (textarea.firstChild) {
            textarea.removeChild(textarea.firstChild);
          }
          const p = document.createElement('p');
          p.setAttribute('dir', 'auto');
          const span = document.createElement('span');
          span.setAttribute('data-lexical-text', 'true');
          span.textContent = expectedText;
          p.appendChild(span);
          textarea.appendChild(p);

          textarea.dispatchEvent(new Event('input', { bubbles: true, cancelable: true }));
          textarea.dispatchEvent(new Event('change', { bubbles: true, cancelable: true }));
          await new Promise(resolve => setTimeout(resolve, 50));
        }

        textarea.blur();
        await new Promise(resolve => setTimeout(resolve, 10));
        textarea.focus();
      } else {
        if (isProseMirror) {
          try {
            const range = document.createRange();
            range.selectNodeContents(textarea);
            const selection = window.getSelection();
            selection.removeAllRanges();
            selection.addRange(range);
          } catch (e) {
            console.log('选中内容失败:', e);
          }
        } else {
          if (document.execCommand) {
            try {
              document.execCommand('selectAll', false, null);
            } catch (e) {}
          }
        }

        let inserted = false;
        if (document.execCommand) {
          try {
            inserted = document.execCommand('insertText', false, ${JSON.stringify(messageText)});
          } catch (e) {
            console.log('execCommand 失败，使用备选方案:', e);
          }
        }

        if (!inserted) {
          if (isProseMirror) {
            try {
              const selection = window.getSelection();
              if (selection.rangeCount > 0) {
                const range = selection.getRangeAt(0);
                range.deleteContents();
                const textNode = document.createTextNode(${JSON.stringify(messageText)});
                range.insertNode(textNode);
                range.setStartAfter(textNode);
                range.collapse(true);
                selection.removeAllRanges();
                selection.addRange(range);
              } else {
                const textNode = document.createTextNode(${JSON.stringify(messageText)});
                textarea.appendChild(textNode);
              }
            } catch (e) {
              console.log('Selection API 插入失败，使用 textContent:', e);
              textarea.textContent = ${JSON.stringify(messageText)};
            }
          } else {
            while (textarea.firstChild) {
              textarea.removeChild(textarea.firstChild);
            }
            if (textarea.textContent !== undefined) {
              textarea.textContent = ${JSON.stringify(messageText)};
            }
          }
        }

        if (isProseMirror) {
          const beforeInputEvent = new InputEvent('beforeinput', {
            bubbles: true,
            cancelable: true,
            data: ${JSON.stringify(messageText)},
            inputType: 'insertText'
          });
          textarea.dispatchEvent(beforeInputEvent);

          const inputEvent = new InputEvent('input', {
            bubbles: true,
            cancelable: true,
            data: ${JSON.stringify(messageText)},
            inputType: 'insertText'
          });
          textarea.dispatchEvent(inputEvent);
        } else {
          textarea.dispatchEvent(new Event('input', { bubbles: true, cancelable: true }));
        }

        textarea.dispatchEvent(new Event('change', { bubbles: true, cancelable: true }));
      }
    }
  `
}

/**
 * 生成处理 textarea/input 元素的脚本片段
 */
function buildTextareaInputScript(messageText: string, modelId: string): string {
  return `
    else if (textarea.tagName === 'TEXTAREA' || textarea.tagName === 'INPUT') {
      // 对于 textarea/input 元素
      textarea.focus();

      // 针对豆包和千问和 DeepSeek：模拟完整的用户输入流程，兼容 React/Semi/Ant Design 受控组件
      if (${JSON.stringify(modelId)} === 'doubao' || ${JSON.stringify(modelId)} === 'qwen' || ${JSON.stringify(modelId)} === 'deepseek') {
        // 选中所有现有内容
        textarea.select();

        // 1. 先触发 beforeinput 事件
        const beforeInputEvent = new InputEvent('beforeinput', {
          bubbles: true,
          cancelable: true,
          data: ${JSON.stringify(messageText)},
          inputType: 'insertText'
        });
        textarea.dispatchEvent(beforeInputEvent);

        // 2. 使用原生 setter 设置值
        const nativeInputValueSetter = Object.getOwnPropertyDescriptor(
          window.HTMLTextAreaElement.prototype, 'value'
        )?.set;

        if (nativeInputValueSetter) {
          nativeInputValueSetter.call(textarea, ${JSON.stringify(messageText)});
        } else {
          textarea.value = ${JSON.stringify(messageText)};
        }

        // 3. 触发 input 事件（React 监听这个）
        const inputEvent = new InputEvent('input', {
          bubbles: true,
          cancelable: false,
          data: ${JSON.stringify(messageText)},
          inputType: 'insertText'
        });
        textarea.dispatchEvent(inputEvent);

        // 4. 触发 change 事件
        textarea.dispatchEvent(new Event('change', { bubbles: true }));

        // 5. 模拟输入法结束（Semi UI 可能监听这个）
        textarea.dispatchEvent(new CompositionEvent('compositionend', {
          bubbles: true,
          data: ${JSON.stringify(messageText)}
        }));

        // 6. 触发 blur 再 focus，强制 React 更新
        textarea.blur();
        await new Promise(resolve => setTimeout(resolve, 50));
        textarea.focus();
      } else {
        textarea.value = ${JSON.stringify(messageText)};
        textarea.dispatchEvent(new Event('input', { bubbles: true, cancelable: true }));
        textarea.dispatchEvent(new Event('change', { bubbles: true, cancelable: true }));
      }
    }
  `
}

/**
 * 生成查找发送按钮的脚本片段
 */
function buildFindSendButtonScript(selectors: ModelSelector): string {
  return `
    // 查找发送按钮
    const buttonSelectors = ${JSON.stringify(selectors.sendButton)};
    let button = null;

    for (const selector of buttonSelectors) {
      const candidates = document.querySelectorAll(selector);
      for (const btn of candidates) {
        // 检查按钮是否可见且未禁用
        const isVisible = btn.offsetParent !== null &&
                         btn.offsetWidth > 0 &&
                         btn.offsetHeight > 0;
        const isEnabled = !btn.disabled &&
                         btn.getAttribute('aria-disabled') !== 'true';

        if (isVisible && isEnabled) {
          button = btn;
          break;
        }
      }
      if (button) break;
    }
  `
}

/**
 * 生成模拟 Enter 键发送的脚本片段
 */
function buildSimulateEnterKeyScript(modelId: string): string {
  return `
    if (!button) {
      // 尝试模拟 Enter 键发送
      textarea.focus();

      // 触发完整的键盘事件序列：keydown -> keypress -> keyup
      const keydownEvent = new KeyboardEvent('keydown', {
        key: 'Enter',
        code: 'Enter',
        keyCode: 13,
        which: 13,
        bubbles: true,
        cancelable: true
      });
      textarea.dispatchEvent(keydownEvent);

      await new Promise(resolve => setTimeout(resolve, 10));

      textarea.dispatchEvent(new KeyboardEvent('keypress', {
        key: 'Enter',
        code: 'Enter',
        keyCode: 13,
        which: 13,
        bubbles: true,
        cancelable: true
      }));

      await new Promise(resolve => setTimeout(resolve, 10));

      textarea.dispatchEvent(new KeyboardEvent('keyup', {
        key: 'Enter',
        code: 'Enter',
        keyCode: 13,
        which: 13,
        bubbles: true,
        cancelable: true
      }));

      await new Promise(resolve => setTimeout(resolve, 200));
      return { success: true, method: 'enter' };
    }

    // 点击发送按钮
    // 对于 Angular Material 按钮，可能需要先触发 focus
    button.focus();
    const clickDelay = (${JSON.stringify(modelId)} === 'doubao' || ${JSON.stringify(modelId)} === 'qwen' || ${JSON.stringify(modelId)} === 'deepseek') ? 500 : 50;
    await new Promise(resolve => setTimeout(resolve, clickDelay));
    button.click();

    // 等待一下确保点击生效
    await new Promise(resolve => setTimeout(resolve, 200));

    return { success: true, method: 'button' };
  `
}

/**
 * 生成清空 contenteditable 的脚本片段
 */
function buildClearContentEditableScript(): string {
  return `
    if (textarea.contentEditable === 'true' || textarea.getAttribute('contenteditable') === 'true') {
      // 对于 contenteditable 元素
      textarea.focus();

      const isLexical = textarea.getAttribute('data-lexical-editor') === 'true' || textarea.dataset?.lexicalEditor === 'true';

      let cleared = false;
      function selectAllContents() {
        try {
          if (document.execCommand) {
            document.execCommand('selectAll', false, null);
            return;
          }
        } catch (e) {}

        try {
          const range = document.createRange();
          range.selectNodeContents(textarea);
          const selection = window.getSelection();
          selection.removeAllRanges();
          selection.addRange(range);
        } catch (e) {}
      }

      for (let attempt = 0; attempt < 3 && !cleared; attempt++) {
        selectAllContents();

        if (isLexical) {
          try {
            const beforeInputEvent = new InputEvent('beforeinput', {
              bubbles: true,
              cancelable: true,
              inputType: 'deleteContentBackward',
              data: null
            });
            textarea.dispatchEvent(beforeInputEvent);
          } catch (e) {}
        }

        if (document.execCommand) {
          try {
            document.execCommand('delete', false, null);
          } catch (e) {}
          try {
            document.execCommand('insertText', false, '');
          } catch (e) {}
        }

        try {
          const selection = window.getSelection();
          selection?.deleteFromDocument?.();
        } catch (e) {}

        await new Promise(resolve => setTimeout(resolve, 30));
        cleared = (textarea.textContent || '').trim() === '';
      }

      if (!cleared) {
        if (isLexical) {
          textarea.innerHTML = '<p dir="auto"><br></p>';
          cleared = (textarea.textContent || '').trim() === '';
        }
        if (!cleared) {
          while (textarea.firstChild) {
            textarea.removeChild(textarea.firstChild);
          }
          if (textarea.textContent !== undefined) {
            textarea.textContent = '';
          }
        }
      }

      if (isLexical) {
        try {
          const inputEvent = new InputEvent('input', {
            bubbles: true,
            cancelable: true,
            inputType: 'deleteContentBackward',
            data: null
          });
          textarea.dispatchEvent(inputEvent);
        } catch (e) {
          textarea.dispatchEvent(new Event('input', { bubbles: true, cancelable: true }));
        }

        textarea.blur();
        await new Promise(resolve => setTimeout(resolve, 10));
        textarea.focus();
      } else {
        try {
          const inputEvent = new InputEvent('input', {
            bubbles: true,
            cancelable: true,
            inputType: 'deleteContentBackward',
            data: null
          });
          textarea.dispatchEvent(inputEvent);
        } catch (e) {
          textarea.dispatchEvent(new Event('input', { bubbles: true, cancelable: true }));
        }
      }

      textarea.dispatchEvent(new Event('change', { bubbles: true, cancelable: true }));

    }
  `
}

/**
 * 生成清空 textarea/input 的脚本片段
 */
function buildClearTextareaScript(): string {
  return `
    else if (textarea.tagName === 'TEXTAREA' || textarea.tagName === 'INPUT') {
      // 对于 textarea/input 元素
      textarea.value = '';
      textarea.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'deleteContentBackward' }));
      textarea.dispatchEvent(new Event('change', { bubbles: true }));
    } else {
      // 尝试通用方法
      if (textarea.textContent !== undefined) {
        textarea.textContent = '';
      }
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    }
  `
}

// ==================== 导出函数：生成完整脚本 ====================

/**
 * 生成发送消息的注入脚本
 * @param message 要发送的消息
 * @param modelId 模型 ID
 * @param selectors 选择器配置
 */
export function generateSendMessageScript(
  message: string,
  modelId: string,
  selectors: ModelSelector
): string {
  const findTextarea = buildFindTextareaScript(selectors)
  const contentEditableInput = buildContentEditableInputScript(message)
  const textareaInput = buildTextareaInputScript(message, modelId)
  const findButton = buildFindSendButtonScript(selectors)
  const simulateEnter = buildSimulateEnterKeyScript(modelId)

  return `
    (async function() {
      try {
        const messageText = ${JSON.stringify(message)};
        const currentModelId = ${JSON.stringify(modelId)};
        // 查找输入框
        ${findTextarea}

        textarea.focus();
        await new Promise(resolve => setTimeout(resolve, 80));

        function normalizeText(s) {
          return (s || '').replace(/\\u200B/g, '').trim();
        }

        function readCurrentInputValue() {
          try {
            if (textarea && textarea.value !== undefined) return textarea.value;
          } catch (e) {}
          return textarea.innerText || textarea.textContent || '';
        }

        const expected = normalizeText(messageText);
        const current = normalizeText(readCurrentInputValue());
        const isAlreadySame = expected ? current === expected : current === '';
        const isRepeated = expected && current && current.length > expected.length && current.split(expected).join('') === '';

        if (!isAlreadySame || isRepeated) {
          ${contentEditableInput}
          ${textareaInput}
          else {
            if (textarea.textContent !== undefined) {
              textarea.textContent = messageText;
            }
            textarea.dispatchEvent(new Event('input', { bubbles: true }));
            textarea.dispatchEvent(new Event('change', { bubbles: true }));
          }
        }

        // 对 textarea/input 强制同步受控组件框架状态
        // insertTextToAll 使用的简单 value= 赋值只能写入 DOM，无法触发 React/Vue
        // 的受控状态更新。此处补发一个 InputEvent，让框架读取 event.target.value
        // 并同步内部状态，确保发送按钮可用。
        if (textarea.tagName === 'TEXTAREA' || textarea.tagName === 'INPUT') {
          textarea.dispatchEvent(new InputEvent('input', {
            bubbles: true,
            cancelable: false,
            data: messageText,
            inputType: 'insertText'
          }));
          textarea.dispatchEvent(new Event('change', { bubbles: true }));
        }

        const postInputDelay = (currentModelId === 'doubao' || currentModelId === 'qwen' || currentModelId === 'deepseek') ? 350 : 80;
        await new Promise(resolve => setTimeout(resolve, postInputDelay));

        ${findButton}
        ${simulateEnter}

      } catch (error) {
        return { success: false, error: error.message };
      }
    })();
  `
}

/**
 * 生成插入文本的注入脚本（不发送）
 * @param message 要插入的消息
 * @param modelId 模型 ID
 * @param selectors 选择器配置
 */
export function generateInsertTextScript(
  message: string,
  modelId: string,
  selectors: ModelSelector
): string {
  const findTextarea = buildFindTextareaScript(selectors)
  const contentEditableInput = buildContentEditableInputScript(message)
  const textareaInput = buildTextareaInputScript(message, modelId)

  return `
    (async function() {
      try {
        const messageText = ${JSON.stringify(message)};
        function normalizeText(s) {
          return (s || '').replace(/\\u200B/g, '').trim();
        }

        // 查找输入框
        ${findTextarea}

        textarea.focus();
        await new Promise(resolve => setTimeout(resolve, 80));

        // 守卫：若输入框已是目标文本（或其重复），跳过注入。
        // 对 Slate/Lexical 等 contenteditable 框架尤其关键——
        // 重复执行 setSlateDomValue 会手搓 Slate 内部 DOM span，触发
        // "Cannot resolve a Slate node from DOM node" 报错。
        // 此守卫与 generateSendMessageScript 的 isAlreadySame/isRepeated 对齐。
        function readCurrentInputValue() {
          try {
            if (textarea && textarea.value !== undefined) return textarea.value;
          } catch (e) {}
          return textarea.innerText || textarea.textContent || '';
        }

        const expected = normalizeText(messageText);
        const current = normalizeText(readCurrentInputValue());
        const isAlreadySame = expected ? current === expected : current === '';
        const isRepeated = expected && current && current.length > expected.length && current.split(expected).join('') === '';

        if (!isAlreadySame || isRepeated) {
          // 设置值（兼容 contenteditable 和 textarea）
          ${contentEditableInput}
          ${textareaInput}
          else {
            // 尝试通用方法
            const textNode = document.createTextNode(messageText);
            textarea.appendChild(textNode);
            textarea.dispatchEvent(new Event('input', { bubbles: true }));
          }
        }

        await new Promise(resolve => setTimeout(resolve, 50));
        return { success: true };

      } catch (error) {
        return { success: false, error: error.message };
      }
    })();
  `
}

/**
 * 生成"仅点击发送按钮"的注入脚本（不重新设值）。
 * 用于任务分配两段式发送的第二段：第一段已用 generateInsertTextScript 注入文本，
 * 本段只查找发送按钮并点击。
 *
 * 设计决策：
 * - 不调用 buildFindTextareaScript：该函数找不到 textarea 时会
 *   `return { success:false }` 终止整个 IIFE，而第二段只需按钮，
 *   不应被 textarea 选择器未命中拖累。
 * - 不调用 buildSimulateEnterKeyScript：它含 Enter 回退分支且依赖
 *   textarea 变量；为避免扩散改动共享函数，改为内联"按钮存在即 click，
 *   否则失败"。
 * - clickDelay 与 buildSimulateEnterKeyScript 一致，保留
 *   doubao/qwen/deepseek 500ms、其他 50ms 的分平台策略。
 *
 * @param modelId 模型 ID
 * @param selectors 选择器配置
 */
export function generateSendOnlyScript(
  modelId: string,
  selectors: ModelSelector
): string {
  const findButton = buildFindSendButtonScript(selectors)
  return `
    (async function() {
      try {
        ${findButton}
        if (!button) {
          return { success: false, error: '未找到发送按钮' };
        }
        button.focus();
        const clickDelay = (${JSON.stringify(modelId)} === 'doubao' || ${JSON.stringify(modelId)} === 'qwen' || ${JSON.stringify(modelId)} === 'deepseek') ? 500 : 50;
        await new Promise(resolve => setTimeout(resolve, clickDelay));
        button.click();
        await new Promise(resolve => setTimeout(resolve, 200));
        return { success: true, method: 'button' };
      } catch (error) {
        return { success: false, error: error.message };
      }
    })();
  `
}

/**
 * 生成清空输入框的注入脚本
 * @param selectors 选择器配置
 */
export function generateClearInputScript(selectors: ModelSelector): string {
  const findTextarea = buildFindTextareaScript(selectors)
  const clearContentEditable = buildClearContentEditableScript()
  const clearTextarea = buildClearTextareaScript()

  return `
    (async function() {
      try {
        // 查找输入框
        ${findTextarea}

        // 清空内容（兼容 contenteditable 和 textarea）
        ${clearContentEditable}
        ${clearTextarea}

        return { success: true };

      } catch (error) {
        return { success: false, error: error.message };
      }
    })();
  `
}

/**
 * 生成读取输入框当前文本内容的注入脚本
 * @param selectors 选择器配置
 */
export function generateGetInputTextScript(selectors: ModelSelector): string {
  const findTextarea = buildFindTextareaScript(selectors)

  return `
    (async function() {
      try {
        ${findTextarea}

        if (!textarea) {
          return { success: false, text: '', error: '未找到输入框' };
        }

        let text = '';
        try {
          if (textarea.value !== undefined && textarea.value !== '') {
            text = textarea.value;
          }
        } catch (e) {}

        if (!text) {
          text = textarea.innerText || textarea.textContent || '';
        }

        // 清理零宽字符
        text = (text || '').replace(/\\u200B/g, '').trim();

        return { success: true, text: text };
      } catch (error) {
        return { success: false, text: '', error: error.message };
      }
    })();
  `
}
