import classNames from 'classnames';
import PropTypes from 'prop-types';
import React from 'react';
import { connect } from 'react-redux';
import Icon from 'vj/components/react/IconComponent';
import { request } from 'vj/utils';

const emojis = [
  '❓', '❗',
  '😀', '😃', '😄', '😁', '😆', '😅', '😂', '🤣',
  '😊', '🙂', '😉', '😍', '🥰', '😘', '😎', '🤔',
  '🤗', '🥳', '😭', '😱', '😴', '🙏', '👏', '👍',
  '👎', '🤝', '💪', '❤️', '💯', '✨', '🔥', '🎉',
  '🌹', '💐', '🙌', '🤩', '😇', '😋', '🤭', '🫡',
];

const mapStateToProps = (state) => ({
  activeId: state.activeId,
  isPosting: state.activeId !== null
    ? state.isPosting[state.activeId]
    : false,
  inputValue: state.activeId !== null
    ? state.inputs[state.activeId]
    : '',
});

const mapDispatchToProps = (dispatch) => ({
  handleChange(id, value) {
    if (id === null) return;
    dispatch({
      type: 'DIALOGUES_INPUT_CHANGED',
      payload: value,
      meta: {
        dialogueId: id,
      },
    });
  },
  postSend(uid, value, attachments, onSent) {
    let req;
    if (attachments.length) {
      const form = new FormData();
      form.append('operation', 'send');
      form.append('uid', String(uid));
      form.append('content', value);
      attachments.forEach((file) => form.append('attachments', file, file.name));
      req = request.postFile('', form);
    } else {
      // Keep ordinary text messages on the existing URL-encoded request path.
      req = request.post('', { operation: 'send', uid, content: value });
    }
    req.then(() => onSent?.(), () => {});
    dispatch({
      type: 'DIALOGUES_POST_SEND',
      payload: req,
      meta: {
        dialogueId: uid,
      },
    });
  },
});

export default connect(mapStateToProps, mapDispatchToProps)(class MessagePadInputContainer extends React.PureComponent {
  constructor(props) {
    super(props);
    this.state = { attachments: [], attachmentError: '', emojiPickerOpen: false };
    this.handleOutsideClick = this.handleOutsideClick.bind(this);
    this.handleDocumentKeyDown = this.handleDocumentKeyDown.bind(this);
  }

  static contextTypes = {
    store: PropTypes.object,
  };

  componentDidMount() {
    document.addEventListener('mousedown', this.handleOutsideClick);
    document.addEventListener('keydown', this.handleDocumentKeyDown);
  }

  componentDidUpdate(prevProps) {
    if (this.props.activeId !== prevProps.activeId) {
      this.clearAttachments();
      this.setState({ attachments: [], attachmentError: '', emojiPickerOpen: false });
    }
    this.focusInput = (
      this.props.activeId !== prevProps.activeId
      || (prevProps.isPosting !== this.props.isPosting && this.props.isPosting === false)
    );
    if (this.focusInput) {
      const { scrollX, scrollY } = window;
      this.textarea?.focus();
      window.scrollTo(scrollX, scrollY);
    }
  }

  componentWillUnmount() {
    document.removeEventListener('mousedown', this.handleOutsideClick);
    document.removeEventListener('keydown', this.handleDocumentKeyDown);
    this.clearAttachments();
  }

  handleOutsideClick(ev) {
    if (this.state.emojiPickerOpen && this.root && !this.root.contains(ev.target)) {
      this.setState({ emojiPickerOpen: false });
    }
  }

  handleDocumentKeyDown(ev) {
    if (ev.key === 'Escape' && this.state.emojiPickerOpen) {
      this.setState({ emojiPickerOpen: false });
    }
  }

  clearAttachments(attachments = this.state.attachments) {
    attachments.forEach(({ previewUrl }) => URL.revokeObjectURL(previewUrl));
  }

  handleKeyDown(ev) {
    if (ev.keyCode === 13 && (ev.ctrlKey || ev.metaKey)) {
      this.submit();
    }
  }

  insertEmoji(emoji) {
    const textarea = this.textarea;
    const value = this.props.inputValue || '';
    const hasInputFocus = textarea && document.activeElement === textarea;
    const start = hasInputFocus ? textarea.selectionStart : value.length;
    const end = hasInputFocus ? textarea.selectionEnd : value.length;
    const nextValue = value.slice(0, start) + emoji + value.slice(end);
    this.props.handleChange(this.props.activeId, nextValue);
    this.setState({ emojiPickerOpen: false }, () => {
      if (!textarea) return;
      const nextCursor = start + emoji.length;
      window.requestAnimationFrame(() => {
        textarea.focus();
        textarea.setSelectionRange(nextCursor, nextCursor);
      });
    });
  }

  addAttachments(files) {
    const incoming = Array.from(files).map((file, index) => {
      if (file.name) return file;
      const extension = file.type === 'image/webp' ? 'webp' : file.type === 'image/jpeg' ? 'jpg' : 'png';
      return new File([file], '截图-' + Date.now() + '-' + index + '.' + extension, { type: file.type });
    });
    const next = [...this.state.attachments.map(({ file }) => file), ...incoming];
    const totalSize = next.reduce((sum, file) => sum + file.size, 0);
    if (next.length > 5) {
      this.setState({ attachmentError: '最多粘贴 5 张截图。' });
      return;
    }
    if (next.some((file) => !['image/png', 'image/jpeg', 'image/webp'].includes(file.type))) {
      this.setState({ attachmentError: '只支持 PNG、JPG 或 WebP 图片。' });
      return;
    }
    if (next.some((file) => file.size <= 0 || file.size > 10 * 1024 * 1024)) {
      this.setState({ attachmentError: '单张截图不能超过 10 MB。' });
      return;
    }
    if (totalSize > 20 * 1024 * 1024) {
      this.setState({ attachmentError: '截图总大小不能超过 20 MB。' });
      return;
    }
    const attachments = [
      ...this.state.attachments,
      ...incoming.map((file) => ({ file, previewUrl: URL.createObjectURL(file) })),
    ];
    this.setState({ attachments, attachmentError: '' });
  }

  handlePaste(ev) {
    const imageItems = Array.from(ev.clipboardData?.items || [])
      .filter((item) => item.kind === 'file' && item.type.startsWith('image/'));
    if (!imageItems.length) return;
    ev.preventDefault();
    if (imageItems.some((item) => !['image/png', 'image/jpeg', 'image/webp'].includes(item.type))) {
      this.setState({ attachmentError: '截图仅支持 PNG、JPG 或 WebP。' });
      return;
    }
    const images = imageItems
      .map((item) => item.getAsFile())
      .filter(Boolean);
    if (!images.length) {
      this.setState({ attachmentError: '没有读到剪贴板中的截图，请重新复制后粘贴。' });
      return;
    }
    this.addAttachments(images);
  }

  submit() {
    if (!this.props.inputValue.trim() && !this.state.attachments.length) return;
    const attachments = this.state.attachments.map(({ file }) => file);
    this.props.postSend(
      this.props.activeId,
      this.props.inputValue,
      attachments,
      () => {
        this.clearAttachments();
        this.setState({ attachments: [], attachmentError: '' });
      },
    );
  }

  render() {
    const cn = classNames('messagepad__input', {
      visible: this.props.activeId !== null,
    });
    return (
      <div className={cn} ref={(ref) => { this.root = ref; }}>
        <div className="messagepad__textarea-container">
          {this.state.attachments.length > 0 && (
            <div className="messagepad__paste-preview" aria-label="待发送截图">
              {this.state.attachments.map(({ file, previewUrl }, index) => (
                <span className="messagepad__paste-preview-item" key={previewUrl}>
                  <img src={previewUrl} alt={file.name} />
                  <button
                    className="messagepad__paste-preview-remove"
                    type="button"
                    aria-label={'移除截图 ' + (index + 1)}
                    title="移除截图"
                    onClick={() => {
                      const attachments = [...this.state.attachments];
                      const [removed] = attachments.splice(index, 1);
                      this.clearAttachments([removed]);
                      this.setState({ attachments, attachmentError: '' });
                    }}
                  >×</button>
                </span>
              ))}
            </div>
          )}
          <textarea
            ref={(ref) => { this.textarea = ref; }}
            data-markdown
            disabled={this.props.isPosting}
            value={this.props.inputValue}
            placeholder="输入消息；截图可直接粘贴到这里"
            onKeyDown={(ev) => this.handleKeyDown(ev)}
            onPaste={(ev) => this.handlePaste(ev)}
            onChange={(ev) => this.props.handleChange(this.props.activeId, ev.target.value)}
          />
          {this.state.attachmentError && <div className="messagepad__attachment-error" role="alert">{this.state.attachmentError}</div>}
        </div>
        <div className="messagepad__actions">
          <div className="messagepad__emoji-control">
            <button
              className="messagepad__emoji-toggle"
              type="button"
              aria-label="打开表情包"
              aria-haspopup="dialog"
              aria-expanded={this.state.emojiPickerOpen}
              aria-controls="messagepad-emoji-picker"
              title="表情包"
              disabled={this.props.isPosting}
              onMouseDown={(ev) => ev.preventDefault()}
              onClick={() => this.setState({ emojiPickerOpen: !this.state.emojiPickerOpen })}
            >😊</button>
            {this.state.emojiPickerOpen && (
              <div
                id="messagepad-emoji-picker"
                className="messagepad__emoji-picker"
                role="dialog"
                aria-label="选择表情包"
                onMouseDown={(ev) => ev.preventDefault()}
              >
                <div className="messagepad__emoji-picker-header">
                  <strong>表情包</strong>
                  <button
                    type="button"
                    aria-label="关闭表情包"
                    onClick={() => this.setState({ emojiPickerOpen: false })}
                  >×</button>
                </div>
                <div className="messagepad__emoji-grid">
                  {emojis.map((emoji) => (
                    <button
                      key={emoji}
                      type="button"
                      aria-label={'插入 ' + emoji}
                      title={emoji}
                      onClick={() => this.insertEmoji(emoji)}
                    >{emoji}</button>
                  ))}
                </div>
              </div>
            )}
          </div>
          <button
            className="messagepad__send"
            disabled={(!this.props.inputValue.trim().length && !this.state.attachments.length) || this.props.isPosting}
            onClick={() => this.submit()}
          >
            <Icon name="send" />
          </button>
        </div>
      </div>
    );
  }
});
