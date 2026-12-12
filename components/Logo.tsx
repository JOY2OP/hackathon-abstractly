import { FileTextIcon } from "@phosphor-icons/react/ssr";

export function Logo() {
  return (
    <div className="logo" aria-label="Abstractly">
      <span className="logoMark" aria-hidden="true">
        <FileTextIcon size={23} />
      </span>
      <span>abstractly</span>
    </div>
  );
}

