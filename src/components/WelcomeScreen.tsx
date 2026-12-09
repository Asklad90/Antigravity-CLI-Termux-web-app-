import { ParticleTitle } from "./ui/particle-title";

export function WelcomeScreen() {
  return (
    <div className="flex-1 flex items-center justify-center px-4 sm:px-6 max-w-4xl w-full mx-auto">
      <ParticleTitle
        text="What will you create today?"
        className="h-[300px] sm:h-[360px]"
      />
    </div>
  );
}
