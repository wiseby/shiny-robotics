"""Two-input H-bridge driver. Both inputs low is the stop state."""


class Motor:
    def __init__(self, forward, backward):
        self.forward = forward
        self.backward = backward
        self.speed = 0
        self.direction = None

    def command(self, step):
        op = step["op"]
        if op == "motor.set_speed":
            self.speed = step["speed"]
        elif op == "motor.forward":
            self.direction = "forward"
        elif op == "motor.backward":
            self.direction = "backward"
        else:
            self.direction = None

        if self.speed == 0 or self.direction is None:
            self.direction = None
            try:
                self.forward.duty_u16(0)
            finally:
                self.backward.duty_u16(0)
        else:
            active, inactive = self.forward, self.backward
            if self.direction == "backward":
                active, inactive = inactive, active
            inactive.duty_u16(0)
            active.duty_u16(self.speed * 65535 // 100)
